/** The marks of what a material is looked for by and of the sorts the ready-made subjects come in, for the column beside them: one thin round stroke, as all of the column's. */
import {
  Aperture, ArrowRightLeft, ArrowUpRight, Baseline, BellRing, Blend, Boxes, BriefcaseBusiness, Building2, Cake, Captions, Car, ChartNoAxesColumn,
  CircleEllipsis, Clapperboard, CloudRain, CloudSun, Coffee, Contrast, Feather, Film, Flag, Flower2, Gamepad2, Gift, Hand, Hash, Heading, Heart,
  HeartPulse, House, IdCard, Landmark, Laugh, Leaf, Lightbulb, MessageCircle, Package, PartyPopper, PawPrint, Radio, Shapes, ShoppingBag, Smile,
  Snowflake, SquareDashed, SquareSplitHorizontal, Sun, ThumbsUp, Users, Utensils, Waves, Wind, Zap, ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import type { PartedKind } from '@/lib/library-parts';

const MARKS: Readonly<Record<PartedKind, Readonly<Record<string, LucideIcon>>>> = {
  music: { warm: Sun, light: Smile, calm: Waves, emotional: Heart, lofi: Coffee, film: Clapperboard, tense: Zap, business: BriefcaseBusiness, electronic: Radio, chinese: Landmark, opening: Flag },
  sound: { transition: Wind, hit: Zap, cue: BellRing, life: House, nature: Leaf, place: Building2, fun: Laugh },
  sticker: { face: Smile, hand: Hand, mark: ArrowUpRight, party: Heart, food: Utensils, animal: PawPrint, nature: CloudSun, people: Users, travel: Car, thing: Package, play: Gamepad2, sign: Hash },
  effect: { light: Sun, particles: Snowflake, weather: CloudRain, film: Film, frame: SquareDashed, party: PartyPopper, comic: MessageCircle, mood: HeartPulse },
  transition: { soft: Blend, slide: ArrowRightLeft, zoom: ZoomIn, wipe: SquareSplitHorizontal, shapes: Shapes, light: Sun, strong: Zap },
  filter: { warm: Sun, cool: Snowflake, film: Film, retro: Aperture, soft: Feather, vivid: Flower2, bw: Contrast },
  text: { title: Heading, art: Baseline, lower: IdCard, notes: ChartNoAxesColumn, fun: Laugh, social: ThumbsUp, party: Gift, end: Flag, caption: Captions },
  template: { life: Coffee, party: Cake, open: Clapperboard, sell: ShoppingBag, tell: Lightbulb },
};
export const isMaterialKind = (kind: string): kind is PartedKind => kind in MARKS;

const drawn = (Mark: LucideIcon) => <Mark size={16} strokeWidth={1.75} aria-hidden />;
export const PartMark = ({ kind, part }: { kind: PartedKind; part: string }) => drawn(part.startsWith('pack:') ? Boxes : MARKS[kind][part] ?? CircleEllipsis);
