import BarChartOutlined from '@mui/icons-material/BarChartOutlined';
import EmojiEventsOutlined from '@mui/icons-material/EmojiEventsOutlined';
import PeopleAltOutlined from '@mui/icons-material/PeopleAltOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import SportsEsportsOutlined from '@mui/icons-material/SportsEsportsOutlined';
import type { SvgIconComponent } from '@mui/icons-material';

export interface ConsumerDestination {
  readonly key: 'library' | 'stats' | 'achievements' | 'profiles' | 'settings';
  readonly label: string;
  /** The bottom bar's label (it has 72 px per item at 360 px). */
  readonly compactLabel: string;
  readonly path: string;
  readonly Icon: SvgIconComponent;
}

/** The consumer shell's destinations, in order: the top bar (≥ 600 px) and the bottom bar (< 600 px) draw the same list. */
export const CONSUMER_DESTINATIONS: readonly ConsumerDestination[] = [
  { key: 'library', label: 'Library', compactLabel: 'Library', path: '/', Icon: SportsEsportsOutlined },
  { key: 'stats', label: 'Stats', compactLabel: 'Stats', path: '/stats', Icon: BarChartOutlined },
  { key: 'achievements', label: 'Achievements', compactLabel: 'Awards', path: '/achievements', Icon: EmojiEventsOutlined },
  { key: 'profiles', label: 'Profiles', compactLabel: 'Profiles', path: '/profiles', Icon: PeopleAltOutlined },
  { key: 'settings', label: 'Settings', compactLabel: 'Settings', path: '/settings', Icon: SettingsOutlined },
];

/** The destination a path belongs to (game details belong to the library). */
export function destinationOf(pathname: string): ConsumerDestination['key'] {
  const match = CONSUMER_DESTINATIONS.find((d) => d.path !== '/' && (pathname === d.path || pathname.startsWith(`${d.path}/`)));
  return match?.key ?? 'library';
}
