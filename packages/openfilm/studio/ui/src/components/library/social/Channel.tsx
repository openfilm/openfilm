import { Aperture } from 'lucide-react';
import { SocialLogo, type SocialPlatform } from '../../SocialLogo';
import type { Platform } from './model';
import styles from './Flow.module.css';

const marks: Record<Platform, [SocialPlatform | undefined, string]> = {
  douyin: ['douyin', 'var(--text)'], xiaohongshu: ['rednote', '#ef435c'], bilibili: ['bilibili', '#39a9d9'],
  weixin: ['channels', '#e49032'], kuaishou: [undefined, '#f97333'], youtube: ['youtube', '#ff4646'],
  instagram: ['instagram', '#e14b91'], tiktok: ['tiktok', 'var(--text)'], x: ['x', 'var(--text)'],
  facebook: [undefined, '#3984f8'], threads: [undefined, 'var(--text)'], linkedin: ['linkedin', '#278ada'],
  pinterest: ['pinterest', '#f34451'],
};

export function Channel({ platform, size = 17 }: { platform: Platform; size?: number }) {
  const [logo, color] = marks[platform];
  return <i className={styles.mark} style={{ color, width: size, fontSize: size }} aria-hidden>
    {logo ? <SocialLogo platform={logo} size={size} /> :
      platform === 'kuaishou' ? <Aperture size={size}/> : platform === 'facebook' ? 'f' : '@'}
  </i>;
}

export function trial(p: Platform) {
  return p !== 'bilibili' && p !== 'douyin' && p !== 'xiaohongshu';
}
