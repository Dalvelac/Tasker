import { focusTotals, maxCustomMinutes, prepare, settle, timeLeft, toggle, type Session } from '../features/focus/session'
import { persist, readSession, volatileSession } from '../features/focus/store'
import type { Task } from '../features/tasks/types'
import { useEffect, useMemo, useState } from 'react'

const presets = [
  { label: '30 minutes', minutes: 30 },
  { label: '1 hour', minutes: 60 },
  { label: '2 hours', minutes: 120 },
]

const radius = 108
const circumference = 2 * Math.PI * radius


function formatTimer(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }

  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function formatDurationLabel(totalSeconds: number) {
  const totalMinutes = Math.round(totalSeconds / 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60

  if (hours > 0 && minutes > 0) return `${hours} hr ${minutes} min`
  if (hours > 0) return hours === 1 ? '1 hour' : `${hours} hours`

  return totalMinutes === 1 ? '1 minute' : `${totalMinutes} minutes`
}

export function PomodoroView({ tasks }: { tasks: Task[] }) {
  const [session, setSession] = useState(readSession)
  const [breakMinutes, setBreakMinutes] = useState(String(session.rest / 60))
  const [pageSize, setPageSize] = useState(10)
  const totals = useMemo(() => focusTotals(session.history), [session.history])
  function label(task: Session['task']) {
    return task ? tasks.find(t => t.id === task.id && t.created_at === task.created)?.title ?? 'Task #' + task.id : 'Unlinked'
  }
  const [, tick] = useState(0)
  const durationSeconds = session.duration
  const remainingSeconds = timeLeft(session)
  const isRunning = session.deadline !== null && remainingSeconds > 0
  const [customHours, setCustomHours] = useState('0')
  const [customMinutes, setCustomMinutes] = useState('45')
  const [isStopConfirming, setIsStopConfirming] = useState(false)

  const progress = durationSeconds === 0 ? 0 : remainingSeconds / durationSeconds
  const isComplete = remainingSeconds === 0
  const hasStarted = session.started || isComplete
  const selectedPreset = useMemo(
    () =>
      presets.find((preset) => preset.minutes * 60 === durationSeconds)?.label ??
      formatDurationLabel(durationSeconds),
    [durationSeconds],
  )

  useEffect(() => {
    const sync = () => setSession(readSession())
    const update = () => {
      const current = readSession()
      const next = settle(current)
      if (next !== current) persist(next)
      tick(value => value + 1)
    }
    window.addEventListener('tasker:focus-change', sync)
    update()
    const interval = isRunning ? window.setInterval(update, 500) : undefined
    window.addEventListener('focus', update)
    window.addEventListener('storage', sync)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(interval)
      window.removeEventListener('tasker:focus-change', sync)
      window.removeEventListener('focus', update)
      window.removeEventListener('storage', sync)
      document.removeEventListener('visibilitychange', update)
    }
  }, [isRunning])
  function selectPreset(minutes: number) {
    if (hasStarted && !isComplete && !window.confirm('Replace the current focus session?')) return
    persist(prepare(readSession(), 'work', minutes * 60))
    setIsStopConfirming(false)
  }

  function getCustomTotalMinutes() {
    const parsedHours = Number(customHours || 0)
    const parsedMinutes = Number(customMinutes || 0)
    const totalMinutes = parsedHours * 60 + parsedMinutes

    if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return null

    return Math.max(1, Math.min(Math.round(totalMinutes), maxCustomMinutes))
  }

  function applyCustomTime() {
    const nextMinutes = getCustomTotalMinutes()
    if (nextMinutes === null) return

    selectPreset(nextMinutes)
    setCustomHours(String(Math.floor(nextMinutes / 60)))
    setCustomMinutes(String(nextMinutes % 60))
  }
  function toggleTimer() {
    if (isComplete && session.phase === 'break') persist(toggle(prepare(readSession(), 'work', session.work)))
    else persist(toggle(readSession()))
    setIsStopConfirming(false)
  }
  function requestStop() {
    if (hasStarted) setIsStopConfirming(true)
  }
  function confirmStop() {
    persist(prepare(readSession(), session.phase, durationSeconds))
    setIsStopConfirming(false)
  }

  const strokeOffset = circumference * (1 - progress)

  return (
    <section className="view pomodoro-view">
      <div className="view-header">
        <div>
          <p className="view-eyebrow">Focus</p>
          <h2 className="view-title">Pomodoro timer</h2>
          <p className="view-description">{session.phase === 'break' ? 'Break' : 'Work'} · {label(session.task)}</p>
        </div>
      </div>

      {volatileSession() && <p role="alert">Browser storage unavailable. New sessions will last only in this tab.</p>}
      <div className="pomodoro-shell card card--pad">
        <div className="pomodoro-ring" aria-label={`${formatTimer(remainingSeconds)} remaining`}>
          <svg className="pomodoro-ring__svg" viewBox="0 0 260 260" role="img" aria-hidden="true">
            <circle className="pomodoro-ring__track" cx="130" cy="130" r={radius} />
            <circle
              className="pomodoro-ring__progress"
              cx="130"
              cy="130"
              r={radius}
              strokeDasharray={circumference}
              strokeDashoffset={strokeOffset}
            />
          </svg>

          <div className="pomodoro-ring__content">
            <strong>{formatTimer(remainingSeconds)}</strong>
            <span>
              {isComplete
                ? 'Session finished'
                : isRunning
                  ? (session.phase === 'break' ? 'Break active' : 'Focus session active')
                  : hasStarted
                    ? 'Paused'
                    : 'Ready to start'}
            </span>
          </div>
        </div>

        <div className="pomodoro-controls">
          <button className="button button--primary" onClick={toggleTimer} type="button">
            {isComplete ? (session.phase === 'break' ? 'Start work' : 'Restart') : isRunning ? 'Pause' : hasStarted ? 'Resume' : 'Start'}
          </button>
          <button className="button button--danger" disabled={!hasStarted} onClick={requestStop} type="button">
            Stop session
          </button>
          {session.task && !session.started && <button className="button" onClick={() => persist({ ...session, task: null })}>Unlink task</button>}
        </div>

        {isStopConfirming && (
          <div className="pomodoro-confirm" role="alert">
            <div>
              <strong>Confirm session reset</strong>
              <span>This will end the active focus block and reset the timer to {selectedPreset}.</span>
            </div>
            <div className="inline-actions">
              <button className="button button--ghost" onClick={() => setIsStopConfirming(false)} type="button">
                Keep session
              </button>
              <button className="button button--danger" onClick={confirmStop} type="button">
                End session
              </button>
            </div>
          </div>
        )}

        <div className="pomodoro-presets" aria-label="Focus presets">
          {presets.map((preset) => (
            <button
              className={`pomodoro-preset ${durationSeconds === preset.minutes * 60 ? 'is-selected' : ''}`}
              key={preset.minutes}
              onClick={() => selectPreset(preset.minutes)}
              type="button"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="pomodoro-custom">
          <label className="form-label" htmlFor="custom-focus-hours">
            Hours
            <input
              className="field pomodoro-custom__input"
              id="custom-focus-hours"
              inputMode="numeric"
              max="12"
              min="0"
              onChange={(event) => setCustomHours(event.target.value)}
              placeholder="0"
              type="number"
              value={customHours}
            />
          </label>
          <label className="form-label" htmlFor="custom-focus-minutes">
            Minutes
            <input
              className="field pomodoro-custom__input"
              id="custom-focus-minutes"
              inputMode="numeric"
              max="59"
              min="0"
              onChange={(event) => setCustomMinutes(event.target.value)}
              placeholder="45"
              type="number"
              value={customMinutes}
            />
          </label>
          <button className="button" onClick={applyCustomTime} type="button">
            Set time
          </button>
        </div>
        <div className="inline-actions">
          <label className="form-label">Break minutes
            <input className="field pomodoro-custom__input" type="number" min={1} max={120} value={breakMinutes}
              onChange={e => setBreakMinutes(e.target.value)} />
          </label>
          <button className="button" disabled={!Number.isInteger(+breakMinutes) || +breakMinutes < 1 || +breakMinutes > 120}
            onClick={() => {
              if (session.started && !window.confirm('End this session and start a break?')) return
              persist(toggle(prepare(readSession(), 'break', +breakMinutes * 60)))
              setIsStopConfirming(false)
            }}>Start break</button>
          {session.phase === 'break' && !session.started && !isComplete &&
            <button className="button" onClick={() => selectPreset(session.work / 60)}>Back to work</button>}
        </div>
      </div>
      <section className="card card--pad focus-history" aria-label="Session history">
        <h3 className="card-title">Session history</h3>
        <p>{formatTimer(totals.seconds)} focused · {totals.completed} completed · {totals.interrupted} interrupted</p>
        {totals.tasks.length > 0 && <details>
          <summary>Time by task</summary>
          {totals.tasks.map(({ task, seconds }) => <p key={task ? task.id + task.created : 'none'}>{label(task)} · {formatTimer(seconds)}</p>)}
        </details>}
        {session.history.slice(0, pageSize).map((entry, i) => <div className="focus-row" key={entry.ended + '-' + i}>
          <time>{new Date(entry.ended).toLocaleString()}</time>
          <span>{entry.phase === 'work' ? label(entry.task) : 'Break'}</span>
          <span>{entry.outcome}</span>
          <strong>{formatTimer(entry.seconds)}</strong>
        </div>)}
        {session.history.length > pageSize && <button className="button" onClick={() => setPageSize(pageSize + 20)}>Show older sessions</button>}
      </section>
    </section>
  )
}
