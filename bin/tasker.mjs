#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { randomUUID } from 'node:crypto'
import { open } from 'node:fs/promises'

const commands = 'add inbox today list done search schedule focus completion help'
const help = [
  'tasker add TITLE [--date YYYY-MM-DD] [--priority LEVEL] [--section ID] [--key UUID]',
  'tasker inbox | today | list | search TEXT [--limit N] [--offset N] [--all]',
  'tasker done ID [--revision N]',
  'tasker schedule ID YYYY-MM-DD [HH:MM [HH:MM]] [--revision N]',
  'tasker focus ID [--minutes N]',
  'tasker completion bash|zsh|fish',
  'Use --json for scripts. Set TASKER_URL for a protected remote deployment.',
].join('\n')
const clean = value => String(value).replace(/[\p{Cc}\p{Cf}]/gu, ' ')
function integer(raw, min = 1, max = Number.MAX_SAFE_INTEGER) {
  const value = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max)
    throw new Error('Invalid numeric argument.')
  return value
}
async function authHeaders(url) {
  const local = ['127.0.0.1','localhost','[::1]'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:')))
    throw new Error('Use an HTTPS Tasker URL or an HTTP loopback address, without credentials, query or fragment.')
  const { TASKER_TOKEN_FILE: path, TASKER_CF_CLIENT_ID: id, TASKER_CF_CLIENT_SECRET: secret } = process.env
  if (!path && !id && !secret) {
    if (!local) throw new Error('Remote requests require TASKER_TOKEN_FILE or a Cloudflare Access service token.')
    return {}
  }
  if (url.protocol !== 'https:') throw new Error('Credentials require HTTPS.')
  if (path && (id || secret)) throw new Error('Choose a single authentication method.')
  if (path) {
    const file = await open(path, 'r')
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size > 16384 || (process.platform !== 'win32' && (info.mode & 0o077)))
        throw new Error('Use a private token file with mode 600.')
      const token = (await file.readFile('utf8')).trim()
      if (!token || /\s/.test(token)) throw new Error('Invalid token file.')
      return { Authorization: 'Bearer ' + token }
    } finally { await file.close() }
  }
  if (!id || !secret) throw new Error('Both Cloudflare Access credentials are required.')
  return { 'CF-Access-Client-Id':id, 'CF-Access-Client-Secret':secret }
}
function completion(shell) {
  switch (shell) {
    case 'bash': return "complete -W '" + commands + "' tasker"
    case 'zsh': return "compdef '_arguments \"1:command:(" + commands + ")\"' tasker"
    case 'fish': return "complete -c tasker -f -n '__fish_use_subcommand' -a '" + commands + "'"
    default: throw new Error('Choose bash, zsh or fish.')
  }
}
function today() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0,10)
}

async function countdown(task, minutes, json) {
  const start = Date.now()
  const seconds = minutes * 60
  if (!json) console.error('Focusing on #' + task.id + ' ' + clean(task.title) + ' · ' + minutes + ' min')
  return new Promise(resolve => {
    const timer = setTimeout(() => finish('completed'), seconds * 1000)
    const stop = () => { process.exitCode = 130; finish('interrupted') }
    function finish(outcome) {
      clearTimeout(timer)
      process.removeListener('SIGINT', stop)
      resolve({ id: task.id, outcome, seconds: Math.min(seconds, Math.floor((Date.now() - start) / 1000)) })
    }
    process.once('SIGINT', stop)
  })
}

async function main() {
  const { values, positionals: [command, ...args] } = parseArgs({
    allowPositionals: true,
    options: {
      help:{type:'boolean',short:'h'},json:{type:'boolean'},all:{type:'boolean'},
      date:{type:'string'},priority:{type:'string'},section:{type:'string'},key:{type:'string'},
      revision:{type:'string'},minutes:{type:'string'},limit:{type:'string'},offset:{type:'string'},
    },
  })
  if (!command || values.help || command === 'help') return console.log(help)
  if (command === 'completion') return console.log(completion(args[0]))
  const allowed = {
    add:['date','priority','section','key'],done:['revision'],schedule:['revision'],focus:['minutes'],
    list:['all','date','priority','section','limit','offset'],inbox:['all','priority','limit','offset'],
    today:['all','priority','section','limit','offset'],search:['all','priority','section','limit','offset'],
  }
  if (!Object.hasOwn(allowed,command)) throw new Error('Unknown command. Run tasker help.')
  for (const key of Object.keys(values))
    if (key !== 'json' && !allowed[command].includes(key)) throw new Error('Unexpected option --' + key)
  const base = new URL(process.env.TASKER_URL || 'http://127.0.0.1:8788')
  const headers = await authHeaders(base)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const root = base.href.replace(/\/+$/, '') + '/api/tasks'
  async function request(suffix, method = 'GET', body, extra) {
    const response = await fetch(root + suffix, {
      method, redirect:'error', signal: AbortSignal.timeout(20000),
      headers:{...headers, 'Content-Type':'application/json','X-Tasker-Time-Zone':zone,...extra},
      body:body ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) throw new Error(response.status === 409 ? 'Conflict (409). Read the task again before retrying.' :
      'Tasker returned HTTP ' + response.status + '. Check the request and authentication.')
    const result = await response.json().catch(() => null)
    if (!result?.data) throw new Error('Expected Tasker JSON. Check your API URL and access policy.')
    return result.data
  }
  function print(data) {
    if (values.json) return console.log(JSON.stringify(data))
    for (const row of Array.isArray(data) ? data : [data]) {
      console.log([row.id, row.date, row.start_time, row.priority, row.status, row.title, row.outcome, row.seconds]
        .filter(v => v != null).map(clean).join('\t'))
    }
  }
  const text = args.join(' ').trim()
  const section = values.section === undefined ? undefined : integer(values.section)
  if (command === 'add') {
    if (!text) throw new Error('A title is required.')
    const key = values.key ?? randomUUID()
    if (!/^[\w.-]{1,128}$/.test(key)) throw new Error('Invalid idempotency key.')
    const result = await request('', 'POST', {title:text,date:values.date,priority:values.priority,section_id:section},
      { 'Idempotency-Key':key })
    return print(await request('/' + integer(result.id)))
  }
  if (['list','today','inbox','search'].includes(command)) {
    if (command === 'search' ? !text : args.length) throw new Error('Check the arguments with tasker help.')
    const query = new URLSearchParams({kind:'planner',summary:'true',timeZone:zone,limit:String(integer(values.limit ?? '100',1,500)),
      offset:String(integer(values.offset ?? '0',0))})
    if (command === 'today') query.set('date',today())
    if (command === 'inbox') query.set('inbox','true')
    if (command === 'search') query.set('q',text)
    if (values.date) query.set('date',values.date)
    if (section) query.set('sectionId',String(section))
    if (values.priority) query.set('priority',values.priority)
    if (values.all) query.set('includeDone','true')
    return print(await request('?' + query))
  }
  if (command === 'schedule' ? args.length < 2 || args.length > 4 : args.length !== 1)
    throw new Error('Check the arguments with tasker help.')
  const id = integer(args[0])
  const task = await request('/' + id)
  if (task.kind !== 'task') throw new Error('Only planner tasks can be changed or focused.')
  if (command === 'focus') return print(await countdown(task, integer(values.minutes ?? '25',1,720), values.json))
  const revision = values.revision === undefined ? task.revision : integer(values.revision,0)
  if (revision !== task.revision) throw new Error('Conflict (409). Read the task again before retrying.')
  if (command === 'done' && task.status === 'done') return print(task)
  const [,date,start,end] = args
  if (command === 'schedule' && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || [start,end].some(v => v !== undefined && !/^\d\d:\d\d$/.test(v))))
    throw new Error('Expected YYYY-MM-DD and optional HH:MM times.')
  const patch = command === 'done' ? {status:'done'} : {date, ...(start ? {start_time:start,end_time:end ?? null,is_all_day:false} : {})}
  await request('/' + id,'PATCH',patch,{'If-Match':String(revision)})
  print(await request('/' + id))
}

main().catch(error => {
  const message = clean(error.message)
  console.error(process.argv.includes('--json') ? JSON.stringify({error:message}) : 'tasker: ' + message)
  process.exitCode = 1
})
