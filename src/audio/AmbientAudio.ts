import type { RemoteAmbientTrack } from '../types/catalog';

interface TrackChannel {
  track: RemoteAmbientTrack;
  audio: HTMLAudioElement;
  lastAppliedVolume: number;
}

/** 播放磁带时，背景音乐自动压低到的比例（28%） */
const DUCK_GAIN = 0.28;

/**
 * 前台多轨背景音乐混音器：
 * - 加载后台配置的已启用多条环境音轨并按各自设定音量叠加循环播放
 * - 磁带播放时自动平滑压低音量（ducking），磁带暂停/停止/退带后平滑恢复
 * - 受前台声音总开关统一控制
 */
export class AmbientAudio {
  private channels: TrackChannel[] = [];
  private masterOn = false;
  private ducked = false;
  private currentMasterGain = 0;
  private currentDuckGain = 1;
  private disposed = false;

  constructor(tracks: RemoteAmbientTrack[] = []) {
    this.setTracks(tracks);
  }

  public hasTracks(): boolean {
    return this.channels.length > 0;
  }

  public isPlaying(): boolean {
    return this.masterOn && this.channels.length > 0;
  }

  public setTracks(tracks: RemoteAmbientTrack[]): void {
    this.clearChannels();
    for (const track of tracks) {
      if (!track.enabled || !track.audioUrl) continue;
      const audio = new Audio(track.audioUrl);
      audio.loop = true;
      audio.preload = 'none';
      audio.volume = 0;
      this.channels.push({
        track,
        audio,
        lastAppliedVolume: -1,
      });
    }
    if (this.masterOn) {
      this.startAll();
    }
  }

  public setMasterOn(on: boolean): void {
    if (this.disposed) return;
    this.masterOn = on;
    if (on) {
      this.startAll();
    } else {
      for (const ch of this.channels) {
        ch.audio.pause();
      }
      this.currentMasterGain = 0;
      this.applyVolumes(true);
    }
  }

  /** 磁带正在播放且未静音时为 true，平滑压低背景音乐 */
  public setDucked(ducked: boolean): void {
    this.ducked = ducked;
  }

  public update(dt: number): void {
    if (this.disposed || this.channels.length === 0) return;

    const targetMaster = this.masterOn ? 1 : 0;
    const targetDuck = this.ducked ? DUCK_GAIN : 1;

    const masterAlpha = 1 - Math.exp(-dt / 0.28);
    const duckAlpha = 1 - Math.exp(-dt / 0.36);

    const prevMaster = this.currentMasterGain;
    const prevDuck = this.currentDuckGain;

    this.currentMasterGain += (targetMaster - this.currentMasterGain) * masterAlpha;
    this.currentDuckGain += (targetDuck - this.currentDuckGain) * duckAlpha;

    if (Math.abs(targetMaster - this.currentMasterGain) < 0.002) this.currentMasterGain = targetMaster;
    if (Math.abs(targetDuck - this.currentDuckGain) < 0.002) this.currentDuckGain = targetDuck;

    if (
      Math.abs(this.currentMasterGain - prevMaster) > 0.0005 ||
      Math.abs(this.currentDuckGain - prevDuck) > 0.0005
    ) {
      this.applyVolumes(false);
    }
  }

  private startAll(): void {
    for (const ch of this.channels) {
      ch.audio.preload = 'auto';
      if (ch.audio.paused) {
        void ch.audio.play().catch(() => {});
      }
    }
    this.applyVolumes(true);
  }

  private applyVolumes(force: boolean): void {
    const scale = this.currentMasterGain * this.currentDuckGain;
    for (const ch of this.channels) {
      const base = Math.max(0, Math.min(1, ch.track.volume));
      const vol = Math.max(0, Math.min(1, base * scale));
      if (force || Math.abs(vol - ch.lastAppliedVolume) > 0.002) {
        ch.audio.volume = vol;
        ch.lastAppliedVolume = vol;
      }
    }
  }

  private clearChannels(): void {
    for (const ch of this.channels) {
      ch.audio.pause();
      ch.audio.src = '';
    }
    this.channels = [];
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.masterOn = false;
    this.clearChannels();
  }
}
