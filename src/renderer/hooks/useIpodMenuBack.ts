/**
 * Back to the iPod menu from an iPod's page (2026-12-13, common/ipod-menu.ts),
 * as an iPod's Menu button goes back: Escape, ← or Delete. Only when the page
 * was opened from the menu (the history's Back lands on it), and only through
 * that history (NavigationContext goBack), so it is the same step as the back
 * pill and ⌘[.
 *
 * Escape is the keyboard host's (useEscape, non-modal: a panel opened later
 * closes first). ← and Delete are a LATE layer: the song list has had them
 * first (Delete removes the selected songs when there are any), and a text
 * field never loses them. Not in the grid or Cover Flow, which own ←.
 */
import { useNavigation } from '../context/NavigationContext'
import { focusStateOf } from '../keyboard'
import { eventKeyName } from '../../common/keymap'
import { backToMenuKey, cameFromMenu } from '../../common/ipod-menu'
import { useEscape, useKeyLayer } from './useKeyboard'

export function useIpodMenuBack(onIpodPage: boolean, listView: boolean): void {
  const { backTo, goBack } = useNavigation()
  const on = onIpodPage && cameFromMenu(backTo)
  useEscape('ipod-menu-back', on, () => goBack(), { modal: false })
  useKeyLayer('ipod-menu-back', on && listView, (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    if (focusStateOf(e.target) !== 'none') return
    if (!backToMenuKey(eventKeyName(e))) return
    e.preventDefault()
    goBack()
    return true
  }, { late: true })
}
