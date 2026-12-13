import {
  ForkKnife, ShoppingCart, Car, AirplaneTilt, DeviceMobile,
  FirstAid, Lightning, User, FilmSlate, BookOpen, ShoppingBag,
  CookingPot, ShieldCheck, CreditCard, House, MonitorPlay,
  ArrowsLeftRight, Gift, Heart, Receipt, Package,
  GasPump, Scissors, Barbell, PawPrint, Baby, Wrench, WifiHigh,
  TShirt, CalendarCheck, Scales, FileText, MapPin,
  QrCode, Bank, Money, Globe, Wallet, DotsThree,
  ChartLineUp, TrendUp, Vault, Coin, Umbrella, Diamond,
  Buildings, CurrencyBtc, Scroll, Briefcase, IdentificationBadge,
  Certificate, Tag, ArrowUDownLeft,
  Handbag, BowlFood, Popcorn, Hammer, Broom, ShirtFolded,
  Phone, Bus, Gavel, Ticket, Confetti,
  MoneyWavy, HandCoins, Coins, Sparkle, ArrowsCounterClockwise,
  CashRegister, Plant, Cigarette,
} from '@phosphor-icons/react'
import { memo } from 'react'
import { getCategory } from '../../lib/categories'

export const ICON_MAP = {
  ForkKnife, ShoppingCart, Car, AirplaneTilt, DeviceMobile,
  FirstAid, Lightning, User, FilmSlate, BookOpen, ShoppingBag,
  CookingPot, ShieldCheck, CreditCard, House, MonitorPlay,
  ArrowsLeftRight, Gift, Heart, Receipt, Package,
  GasPump, Scissors, Barbell, PawPrint, Baby, Wrench, WifiHigh,
  TShirt, CalendarCheck, Scales, FileText, MapPin,
  QrCode, Bank, Money, Globe, Wallet, DotsThree,
  ChartLineUp, TrendUp, Vault, Coin, Umbrella, Diamond,
  Buildings, CurrencyBtc, Scroll, Briefcase, IdentificationBadge,
  Certificate, Tag, ArrowUDownLeft,
  Handbag, BowlFood, Popcorn, Hammer, Broom, ShirtFolded,
  Phone, Bus, Gavel, Ticket, Confetti,
  MoneyWavy, HandCoins, Coins, Sparkle, ArrowsCounterClockwise,
  CashRegister, Plant, Cigarette,
}

function CategoryIcon({ categoryId, id, size = 20, className = '' }) {
  const cat  = getCategory(categoryId || id)
  const Icon = ICON_MAP[cat.icon] || Tag

  return (
    <div
      className={`category-icon-wrap flex items-center justify-center rounded-full flex-shrink-0 ${className}`}
      style={{
        width: size + 12,
        height: size + 12,
        ...(cat.color ? {
          '--cat-color': cat.color,
          background: 'color-mix(in srgb, var(--cat-color) 18%, var(--ds-surface))',
        } : { backgroundColor: 'var(--ds-surface-container)' }),
      }}
    >
      <Icon
        size={size}
        weight="duotone"
        color="currentColor"
      />
    </div>
  )
}

export default memo(CategoryIcon)
