import { runFocus } from '../features/focus/store'
import type { Task } from '../features/tasks/types'
import { beforeNavigation, commitRoute, viewUrl } from './routes'

export function startTaskFocus(task: Task) {
  beforeNavigation(() => {
    if (runFocus('task', task)) commitRoute(viewUrl('focus'))
  })
}
