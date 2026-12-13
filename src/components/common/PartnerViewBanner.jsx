import { Eye } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'framer-motion'
import { useActiveWallet } from '../../lib/walletStore'
import { getAuthUserId } from '../../lib/authStore'
import { useAuth } from '../../context/AuthContext'
import { M3_SPRING_SNAPPY } from '../../lib/animations'

export default function PartnerViewBanner() {
  const activeWalletUserId = useActiveWallet()
  const isViewingPartner = !!activeWalletUserId && activeWalletUserId !== getAuthUserId()
  const { linkedProfiles } = useAuth()
  const activePartnerProfile = isViewingPartner
    ? (linkedProfiles || []).find(p => p.id === activeWalletUserId)
    : null
  const showBanner = Boolean(isViewingPartner && activePartnerProfile)

  return (
    <div
      className="fixed bottom-safe-bottom-nav left-0 right-0 mx-auto max-w-md px-4 pb-4 z-20 pointer-events-none"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 80px)' }}
    >
      <AnimatePresence>
        {showBanner && (
          <motion.div
            key="partner-view-pill"
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={M3_SPRING_SNAPPY}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-pill bg-warning-bg border border-warning-border shadow-md pointer-events-auto"
            role="status"
            aria-live="polite"
          >
            <Eye size={13} className="text-warning-text shrink-0" />
            <span className="text-[11px] font-semibold text-warning-text">
              Viewing {activePartnerProfile.display_name}&apos;s wallet — read only
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
