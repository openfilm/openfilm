/**
 * The marks a plugin names instead of drawing its own: its own `icon` (plugin.json), a tool of the top bar, and the
 * pill of a thing it puts into the app's chat (a reference's `icon`). One table for Studio and the app's chat, so a
 * thing looks the same on the timeline's menu, in the composer and in a message sent. A plugin that wants a mark not
 * here gives a data: picture instead.
 */
import {
  AudioLines, Blocks, Bookmark, Box, Brackets, Camera, Captions, ChartLine, Circle, Clapperboard, Clock3, Crop, FileText, Film,
  FolderOpen, Globe, Hash, Image, Layers, LayoutGrid, Link, List, MapPin, MessageSquare, Mic, MousePointer2, Music, Palette,
  Paperclip, PenLine, Projector, Quote, Rows3, Scissors, Shapes, SlidersHorizontal, Sparkles, Spline, Square, SquareDashed,
  Star, Sun, Table, Tag, Type, User, Video, Wand2, Waves, Workflow, type LucideIcon,
} from 'lucide-react';

export const MARKS: Readonly<Record<string, LucideIcon>> = Object.freeze({
  /* what plugins have used as their own icon */
  film: Film, folder: FolderOpen, scissors: Scissors, workflow: Workflow, clapperboard: Clapperboard, audio: AudioLines,
  palette: Palette, layers: Layers, projector: Projector, spline: Spline, box: Box, globe: Globe,
  /* things pointed at */
  pointer: MousePointer2, crop: Crop, clock: Clock3, brackets: Brackets, rows: Rows3, quote: Quote, paperclip: Paperclip,
  frame: SquareDashed, shapes: Shapes, video: Video, mic: Mic, waves: Waves, music: Music, captions: Captions, blocks: Blocks,
  /* more, for anyone's */
  image: Image, pen: PenLine, type: Type, sparkles: Sparkles, sliders: SlidersHorizontal, sun: Sun, wand: Wand2, camera: Camera,
  user: User, 'map-pin': MapPin, 'file-text': FileText, table: Table, chart: ChartLine, square: Square, circle: Circle,
  star: Star, tag: Tag, bookmark: Bookmark, link: Link, hash: Hash, list: List, grid: LayoutGrid, message: MessageSquare,
});

/** The mark a name stands for; null for a name not in the table (a data: picture is drawn as a picture instead). */
export function markOf(name: string | undefined | null): LucideIcon | null {
  return name ? MARKS[name] ?? null : null;
}
