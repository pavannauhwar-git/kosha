import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { House, Plus } from '@phosphor-icons/react'
import Bills from '../components/obligations/Bills'
import PageBackHeaderPage from '../components/layout/PageBackHeaderPage'
import PartnerViewBanner from '../components/common/PartnerViewBanner'
import { getAuthUserId } from '../lib/authStore'
import { useActiveWallet } from '../lib/walletStore'

export default function BillsPage() {
  const navigate = useNavigate()
  const activeWalletUserId = useActiveWallet()
  const isViewingPartner = !!activeWalletUserId && activeWalletUserId !== getAuthUserId()
  const [showAdd, setShowAdd] = useState(false)
  const lastFabPointerUpRef = useRef(0)

  const openAdd = () => {
    setShowAdd(true)
  }

  return (
    <PageBackHeaderPage
      title="Bills & Dues"
      onBack={() => navigate('/obligations')}
      contentClassName="page"
      rightSlot={(
        <button
          type="button"
          onClick={() => navigate('/')}
          className="w-9 h-9 rounded-full flex items-center justify-center bg-kosha-surface-2 transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.2,0,0,1)] active:scale-95 active:bg-kosha-border"
          aria-label="Go to home"
        >
          <House size={16} className="text-ink-2" />
        </button>
      )}
    >
      <div className="page-stack h-full">
        <div className="h-full">
          <Bills
            embedded
            tabParam="billsTab"
            showAddExternal={showAdd}
            onShowAddChange={setShowAdd}
            isViewingPartner={isViewingPartner}
          />
        </div>
      </div>

      {!isViewingPartner && (
        <button
          type="button"
          className="fab"
          aria-label="Add bill"
          onPointerUp={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return
            lastFabPointerUpRef.current = Date.now()
            openAdd()
          }}
          onClick={() => {
            if (Date.now() - lastFabPointerUpRef.current < 700) return
            openAdd()
          }}
        >
          <Plus size={24} className="text-brand-on" />
        </button>
      )}
      <PartnerViewBanner />
    </PageBackHeaderPage>
  )
}
