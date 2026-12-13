import { useCallback, useState } from 'react'
import { readLocalStorage, writeLocalStorage } from '../lib/safeStorage'

const SWIPE_HINT_DISMISSED_KEY = 'kosha:swipe-delete-hint-dismissed-v1'
const SWIPE_HINT_LEARNED_KEY = 'kosha:swipe-delete-hint-learned-v1'
const SWIPE_HINT_NUDGED_KEY = 'kosha:swipe-delete-hint-nudged-v1'

export function useSwipeHint() {
  const [showSwipeHint, setShowSwipeHint] = useState(() => (
    readLocalStorage(SWIPE_HINT_DISMISSED_KEY, '0') !== '1'
    && readLocalStorage(SWIPE_HINT_LEARNED_KEY, '0') !== '1'
  ))
  const [triggerSwipeNudge, setTriggerSwipeNudge] = useState(
    () => readLocalStorage(SWIPE_HINT_NUDGED_KEY, '0') !== '1'
  )

  const dismissSwipeHint = useCallback(() => {
    setShowSwipeHint(false)
    writeLocalStorage(SWIPE_HINT_DISMISSED_KEY, '1')
  }, [])

  const handleSwipeHintLearned = useCallback(() => {
    setShowSwipeHint(false)
    writeLocalStorage(SWIPE_HINT_LEARNED_KEY, '1')
  }, [])

  const handleAutoNudgeDone = useCallback(() => {
    setTriggerSwipeNudge(false)
    writeLocalStorage(SWIPE_HINT_NUDGED_KEY, '1')
  }, [])

  return {
    showSwipeHint,
    triggerSwipeNudge,
    dismissSwipeHint,
    handleSwipeHintLearned,
    handleAutoNudgeDone,
  }
}
