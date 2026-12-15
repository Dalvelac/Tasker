import { createSection, updateSection } from '../sections/api'
import { createTask, listTasks, updateTask } from '../tasks/api'
import { createNotebookActionSet, type NotebookActionDependencies } from './actionCore'
import { uniqueNotebookName } from './utils'

export function createNotebookActions(dependencies: NotebookActionDependencies) {
  return createNotebookActionSet(dependencies, {
    createSection,
    createTask,
    listSectionNotes: (sectionId) => listTasks({ kind: 'vault', includeDone: true, summary: true, sectionId }),
    uniqueNotebookName,
    updateSection,
    updateTask,
  })
}
