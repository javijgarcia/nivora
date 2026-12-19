import {
  Banknote,
  Briefcase,
  Car,
  CreditCard,
  Dumbbell,
  GraduationCap,
  HeartPulse,
  House,
  Landmark,
  Laptop,
  type LucideIcon,
  Percent,
  PiggyBank,
  Plane,
  Repeat,
  ShoppingBag,
  ShoppingBasket,
  Tag,
  Ticket,
  TrendingUp,
  Utensils,
  Wallet,
} from 'lucide-react'
import type { AccountType } from '@/types/db'

const categoryIcons: Record<string, LucideIcon> = {
  'shopping-basket': ShoppingBasket,
  car: Car,
  home: House,
  utensils: Utensils,
  ticket: Ticket,
  'heart-pulse': HeartPulse,
  dumbbell: Dumbbell,
  'shopping-bag': ShoppingBag,
  repeat: Repeat,
  'graduation-cap': GraduationCap,
  plane: Plane,
  tag: Tag,
  briefcase: Briefcase,
  percent: Percent,
  laptop: Laptop,
  'trending-up': TrendingUp,
  'piggy-bank': PiggyBank,
}

export function CategoryIcon({ name, className }: { name?: string | null; className?: string }) {
  const Icon = (name ? categoryIcons[name] : undefined) ?? Tag
  return <Icon className={className} aria-hidden="true" />
}

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  checking: 'Cuenta corriente',
  savings: 'Cuenta de ahorro',
  cash: 'Efectivo',
  card: 'Tarjeta',
  investment: 'Cuenta de inversión',
  other: 'Otra cuenta',
}

const accountIcons: Record<AccountType, LucideIcon> = {
  checking: Landmark,
  savings: PiggyBank,
  cash: Banknote,
  card: CreditCard,
  investment: TrendingUp,
  other: Wallet,
}

export function AccountTypeIcon({ type, className }: { type: AccountType; className?: string }) {
  const Icon = accountIcons[type] ?? Wallet
  return <Icon className={className} aria-hidden="true" />
}

export function accountIconName(type: AccountType): string {
  return { checking: 'landmark', savings: 'piggy-bank', cash: 'banknote', card: 'credit-card', investment: 'trending-up', other: 'wallet' }[type]
}
