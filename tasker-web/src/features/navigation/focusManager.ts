export function getVisibleTaskCards(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('article.task-card[data-task-id]')].filter(
    (el) => el.offsetParent !== null,
  )
}

export function getActivePaneRoot(activePane: 'primary' | 'secondary'): ParentNode {
  const pane = document.querySelector<HTMLElement>(`[data-pane="${activePane}"]`)
  return pane ?? document.getElementById('main-content') ?? document
}

export function focusTaskCard(element: HTMLElement | null): number | null {
  if (!element) return null
  element.focus({ preventScroll: false })
  element.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  const id = Number(element.dataset.taskId)
  return Number.isInteger(id) && id > 0 ? id : null
}

export function moveTaskFocus(
  direction: 'next' | 'prev' | 'first' | 'last',
  activePane: 'primary' | 'secondary' = 'primary',
): number | null {
  const root = getActivePaneRoot(activePane)
  const cards = getVisibleTaskCards(root)
  if (cards.length === 0) return null

  if (direction === 'first') return focusTaskCard(cards[0])
  if (direction === 'last') return focusTaskCard(cards[cards.length - 1])

  const active = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>('article.task-card[data-task-id]') : null
  const currentIndex = active ? cards.indexOf(active) : -1

  if (currentIndex === -1) {
    return focusTaskCard(direction === 'next' ? cards[0] : cards[cards.length - 1])
  }

  const nextIndex =
    direction === 'next'
      ? Math.min(cards.length - 1, currentIndex + 1)
      : Math.max(0, currentIndex - 1)
  return focusTaskCard(cards[nextIndex])
}

export function getFocusedTaskId(hoveredId: number | null): number | null {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const focusedCard = active?.closest<HTMLElement>('[data-task-id]')
  if (focusedCard) {
    const id = Number(focusedCard.dataset.taskId)
    if (Number.isInteger(id) && id > 0) return id
  }
  if (hoveredId && document.querySelector(`[data-task-id="${hoveredId}"]:hover`)) {
    return hoveredId
  }
  return null
}
