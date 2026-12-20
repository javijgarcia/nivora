import {
  Baby,
  Banknote,
  Beer,
  Bike,
  BookOpen,
  Briefcase,
  Bus,
  Building2,
  Car,
  CircleDollarSign,
  Coffee,
  Coins,
  CreditCard,
  Dog,
  Droplet,
  Dumbbell,
  Film,
  Fuel,
  Gamepad2,
  Gem,
  Gift,
  GraduationCap,
  HandCoins,
  Hammer,
  HeartPulse,
  House,
  Landmark,
  Laptop,
  type LucideIcon,
  Music,
  Percent,
  Pill,
  PiggyBank,
  Pizza,
  Plane,
  Receipt,
  Repeat,
  Scissors,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  Smartphone,
  Sparkles,
  Stethoscope,
  Tag,
  Ticket,
  Train,
  TrendingUp,
  Umbrella,
  Utensils,
  Wallet,
  Wifi,
  Wrench,
  Zap,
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
  coffee: Coffee,
  pizza: Pizza,
  beer: Beer,
  gift: Gift,
  music: Music,
  film: Film,
  gamepad: Gamepad2,
  baby: Baby,
  dog: Dog,
  shirt: Shirt,
  smartphone: Smartphone,
  wifi: Wifi,
  zap: Zap,
  droplet: Droplet,
  fuel: Fuel,
  bus: Bus,
  train: Train,
  bike: Bike,
  hammer: Hammer,
  wrench: Wrench,
  'book-open': BookOpen,
  stethoscope: Stethoscope,
  pill: Pill,
  scissors: Scissors,
  sparkles: Sparkles,
  umbrella: Umbrella,
  building: Building2,
  gem: Gem,
  coins: Coins,
  'hand-coins': HandCoins,
  receipt: Receipt,
  'circle-dollar': CircleDollarSign,
}

/** Iconos que el usuario puede elegir para una categoría. La validación del servidor usa esta misma lista. */
export const CATEGORY_ICON_NAMES = Object.keys(categoryIcons)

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
