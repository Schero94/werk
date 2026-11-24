import type {VIEW_ICONS} from '@n8n-loop/protocol/host-api/views';
// What view-kit.tsx, view-registry.tsx and view-card.tsx share that isn't a component: the icon map, tone colours,
// and the picked/typed values a card's buttons read. Kept out of the .tsx files so fast refresh keeps working.
import {
  AlertTriangleIcon,
  BedDoubleIcon,
  BellIcon,
  BotIcon,
  CalendarIcon,
  CarIcon,
  CheckIcon,
  CircleDashedIcon,
  CircleDotDashedIcon,
  CircleDotIcon,
  CircleIcon,
  ClockIcon,
  CloudIcon,
  CloudRainIcon,
  CloudSunIcon,
  CodeIcon,
  CreditCardIcon,
  FileTextIcon,
  GitPullRequestIcon,
  GlobeIcon,
  HomeIcon,
  HotelIcon,
  LayoutGridIcon,
  LineChartIcon,
  LinkIcon,
  ListIcon,
  LockIcon,
  type LucideIcon,
  MailIcon,
  MapPinIcon,
  MessageSquareIcon,
  PackageIcon,
  PlaneIcon,
  PlugIcon,
  ScaleIcon,
  ShoppingBagIcon,
  SnowflakeIcon,
  StarIcon,
  SunIcon,
  TicketIcon,
  TrainFrontIcon,
  UserIcon,
  UsersIcon,
  UtensilsIcon,
} from 'lucide-react';
import {createContext} from 'react';

export type Tone = 'good' | 'warn' | 'bad';

export const ICONS: Record<(typeof VIEW_ICONS)[number], LucideIcon> = {
  plane: PlaneIcon,
  hotel: HotelIcon,
  bed: BedDoubleIcon,
  food: UtensilsIcon,
  cloud: CloudIcon,
  'cloud-sun': CloudSunIcon,
  sun: SunIcon,
  rain: CloudRainIcon,
  snow: SnowflakeIcon,
  package: PackageIcon,
  bag: ShoppingBagIcon,
  calendar: CalendarIcon,
  mail: MailIcon,
  message: MessageSquareIcon,
  pr: GitPullRequestIcon,
  issue: CircleDotIcon,
  ticket: TicketIcon,
  user: UserIcon,
  users: UsersIcon,
  chart: LineChartIcon,
  pin: MapPinIcon,
  car: CarIcon,
  train: TrainFrontIcon,
  card: CreditCardIcon,
  file: FileTextIcon,
  bell: BellIcon,
  scale: ScaleIcon,
  plug: PlugIcon,
  lock: LockIcon,
  grid: LayoutGridIcon,
  check: CheckIcon,
  bot: BotIcon,
  circle: CircleIcon,
  'circle-dashed': CircleDashedIcon,
  'circle-half': CircleDotDashedIcon,
  clock: ClockIcon,
  star: StarIcon,
  alert: AlertTriangleIcon,
  link: LinkIcon,
  home: HomeIcon,
  globe: GlobeIcon,
  code: CodeIcon,
  list: ListIcon,
};

export const iconOf = (name?: string): LucideIcon | undefined =>
  name ? ICONS[name as keyof typeof ICONS] : undefined;

/** Coloured words: good news, attention, bad news. The diff colours read in both themes, as the sidebar's marks do. */
export const TONE_TEXT: Record<Tone, string> = {
  good: 'text-diff-insert-ink',
  warn: 'text-attention',
  bad: 'text-diff-delete-ink',
};

/**
 * What the reader picked and typed in a view's Choice and Form elements, by name, so a button's reply can carry it
 * ("Nudge {who}"). The card owns it; see view-card.tsx.
 */
export interface ViewValues {
  get: (name: string) => string | string[] | undefined;
  set: (name: string, value: string | string[]) => void;
}

export const ViewValuesContext = createContext<ViewValues>({
  get: () => undefined,
  set: () => {},
});

/** Elements that draw their own rows edge to edge, so their band has no padding. */
export const FLUSH = new Set([
  'Rows',
  'Days',
  'Events',
  'Schedule',
  'Compare',
  'Choice',
]);
