import {
  BookMarked,
  BookOpen,
  Bookmark,
  Briefcase,
  CalendarDays,
  Camera,
  CheckSquare,
  Clock3,
  Code2,
  Coffee,
  Coins,
  Compass,
  CreditCard,
  Dumbbell,
  FileText,
  Film,
  Flag,
  FlaskConical,
  Folder,
  Gamepad2,
  Gift,
  Globe,
  GraduationCap,
  Heart,
  Home,
  Leaf,
  Lightbulb,
  ListTodo,
  Map,
  MapPin,
  Microscope,
  Mountain,
  Music,
  NotebookPen,
  Palette,
  PenLine,
  Plane,
  Puzzle,
  Receipt,
  Rocket,
  ShoppingCart,
  Sparkles,
  Stethoscope,
  StickyNote,
  Target,
  Trophy,
  Utensils,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { TranslationKey } from './i18n.ts';

export const NOTE_ICON_PREFIX = 'lucide:';
export const NOTE_ICON_MAX_LENGTH = 64;

export interface NoteIconItem {
  name: string;
  icon: LucideIcon;
}

export interface NoteIconGroup {
  id: string;
  labelKey: TranslationKey;
  colorClass: string;
  softClass: string;
  icons: NoteIconItem[];
}

/** Curated note icons. Each category shares one color from the theme palette. */
export const NOTE_ICON_GROUPS: NoteIconGroup[] = [
  {
    id: 'general',
    labelKey: 'iconGroupGeneral',
    colorClass: 'text-sky-600',
    softClass: 'bg-sky-500/10',
    icons: [
      { name: 'FileText', icon: FileText },
      { name: 'NotebookPen', icon: NotebookPen },
      { name: 'StickyNote', icon: StickyNote },
      { name: 'Bookmark', icon: Bookmark },
      { name: 'BookOpen', icon: BookOpen },
      { name: 'Folder', icon: Folder },
    ],
  },
  {
    id: 'work',
    labelKey: 'iconGroupWork',
    colorClass: 'text-indigo-600',
    softClass: 'bg-indigo-500/10',
    icons: [
      { name: 'Briefcase', icon: Briefcase },
      { name: 'Target', icon: Target },
      { name: 'ListTodo', icon: ListTodo },
      { name: 'CheckSquare', icon: CheckSquare },
      { name: 'CalendarDays', icon: CalendarDays },
      { name: 'Clock3', icon: Clock3 },
    ],
  },
  {
    id: 'ideas',
    labelKey: 'iconGroupIdeas',
    colorClass: 'text-amber-600',
    softClass: 'bg-amber-500/10',
    icons: [
      { name: 'Lightbulb', icon: Lightbulb },
      { name: 'Sparkles', icon: Sparkles },
      { name: 'Rocket', icon: Rocket },
      { name: 'Puzzle', icon: Puzzle },
      { name: 'Trophy', icon: Trophy },
      { name: 'Flag', icon: Flag },
    ],
  },
  {
    id: 'learning',
    labelKey: 'iconGroupLearning',
    colorClass: 'text-violet-600',
    softClass: 'bg-violet-500/10',
    icons: [
      { name: 'GraduationCap', icon: GraduationCap },
      { name: 'BookMarked', icon: BookMarked },
      { name: 'FlaskConical', icon: FlaskConical },
      { name: 'Microscope', icon: Microscope },
      { name: 'Compass', icon: Compass },
      { name: 'PenLine', icon: PenLine },
    ],
  },
  {
    id: 'life',
    labelKey: 'iconGroupLife',
    colorClass: 'text-rose-600',
    softClass: 'bg-rose-500/10',
    icons: [
      { name: 'Heart', icon: Heart },
      { name: 'Home', icon: Home },
      { name: 'Utensils', icon: Utensils },
      { name: 'Dumbbell', icon: Dumbbell },
      { name: 'Leaf', icon: Leaf },
      { name: 'Stethoscope', icon: Stethoscope },
    ],
  },
  {
    id: 'finance',
    labelKey: 'iconGroupFinance',
    colorClass: 'text-emerald-600',
    softClass: 'bg-emerald-500/10',
    icons: [
      { name: 'Wallet', icon: Wallet },
      { name: 'ShoppingCart', icon: ShoppingCart },
      { name: 'CreditCard', icon: CreditCard },
      { name: 'Coins', icon: Coins },
      { name: 'Gift', icon: Gift },
      { name: 'Receipt', icon: Receipt },
    ],
  },
  {
    id: 'travel',
    labelKey: 'iconGroupTravel',
    colorClass: 'text-cyan-600',
    softClass: 'bg-cyan-500/10',
    icons: [
      { name: 'Plane', icon: Plane },
      { name: 'Map', icon: Map },
      { name: 'MapPin', icon: MapPin },
      { name: 'Globe', icon: Globe },
      { name: 'Mountain', icon: Mountain },
      { name: 'Camera', icon: Camera },
    ],
  },
  {
    id: 'hobbies',
    labelKey: 'iconGroupHobbies',
    colorClass: 'text-fuchsia-600',
    softClass: 'bg-fuchsia-500/10',
    icons: [
      { name: 'Music', icon: Music },
      { name: 'Film', icon: Film },
      { name: 'Palette', icon: Palette },
      { name: 'Gamepad2', icon: Gamepad2 },
      { name: 'Coffee', icon: Coffee },
      { name: 'Code2', icon: Code2 },
    ],
  },
];

export const NOTE_ICON_INDEX: Record<string, { icon: LucideIcon; colorClass: string }> = Object.fromEntries(
  NOTE_ICON_GROUPS.flatMap((group) =>
    group.icons.map((item) => [item.name, { icon: item.icon, colorClass: group.colorClass }]),
  ),
);

export function noteIconValue(name: string): string {
  return `${NOTE_ICON_PREFIX}${name}`;
}
