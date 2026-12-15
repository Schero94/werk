import {host} from '@/lib/host';

import {buildVoiceInstructions, VOICE_TOOLS} from './voice-tools';
import type {
  VoiceAppSnapshot,
  VoiceMode,
  VoiceStatus,
  VoiceToolResult,
} from './voice-types';

export interface RealtimeClientCallbacks {
  onStatus: (status: VoiceStatus) => void;
  onLevel: (level: number) => void;
  onTranscript: (text: string, final: boolean) => void;
  onAssistantText: (text: string) => void;
  onToolCall: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<VoiceToolResult>;
  onModel: (model: string) => void;
  onError: (message: string) => void;
  onClosed: () => void;
}

interface RealtimeServerEvent {
  type?: string;
  delta?: string;
  transcript?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  error?: {message?: string; code?: string};
}

export class OpenAIRealtimeClient {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private stream: MediaStream | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private levelRaf = 0;
  private lastLevelAt = 0;

  private mode: VoiceMode = 'vad';
  private muted = false;
  private pttHeld = false;
  private spokenReplies = false;
  private closed = false;

  private responseInFlight = false;
  private pendingToolOutputs = 0;
  private needsFollowupResponse = false;
  private lastInstructions = '';
  private currentTranscript = '';
  private currentAssistantText = '';

  constructor(private readonly cb: RealtimeClientCallbacks) {}

  async connect(opts: {
    snapshot: VoiceAppSnapshot;
    mode: VoiceMode;
    spokenReplies: boolean;
    model?: string;
  }): Promise<void> {
    this.closed = false;
    this.mode = opts.mode;
    this.spokenReplies = opts.spokenReplies;
    this.muted = false;
    this.pttHeld = false;
    this.cb.onStatus('connecting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (this.closed) {
        stream.getTracks().forEach(t => t.stop());

        return;
      }

      this.stream = stream;
      this.syncTrackEnabled();
      this.startMeter(stream);

      const pc = new RTCPeerConnection();
      this.pc = pc;

      const audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      audioEl.muted = !this.spokenReplies;
      this.audioEl = audioEl;

      pc.ontrack = e => {
        if (this.audioEl && e.streams[0]) {
          this.audioEl.srcObject = e.streams[0];
        }
      };

      pc.onconnectionstatechange = () => {
        if (this.closed) return;
        const st = pc.connectionState;

        if (st === 'failed' || st === 'disconnected' || st === 'closed') {
          this.cb.onError('Voice connection dropped.');
          this.disconnect();
        }
      };

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      const dc = pc.createDataChannel('oai-events');
      this.dc = dc;

      dc.onopen = () => {
        if (this.closed) return;
        this.sendSessionUpdate(opts.snapshot, true);
        this.cb.onStatus('listening');
      };

      dc.onmessage = ev => {
        if (this.closed || typeof ev.data !== 'string') return;

        try {
          const msg = JSON.parse(ev.data) as RealtimeServerEvent;
          this.handleEvent(msg);
        } catch {
          // Ignore malformed events.
        }
      };

      dc.onclose = () => {
        if (!this.closed) this.disconnect();
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (!offer.sdp) throw new Error('Could not create WebRTC SDP offer.');

      const result = await host.voiceRealtimeConnect({
        sdp: offer.sdp,
        model: opts.model,
        outputModalities: this.spokenReplies ? ['audio'] : ['text'],
      });

      if (this.closed) return;

      this.cb.onModel(result.model);
      await pc.setRemoteDescription({type: 'answer', sdp: result.sdp});
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to start voice control.';

      this.cb.onError(msg);
      this.disconnect(true);
      throw err;
    }
  }

  disconnect(keepError = false): void {
    if (this.closed) return;
    this.closed = true;

    if (this.levelRaf) {
      cancelAnimationFrame(this.levelRaf);
      this.levelRaf = 0;
    }

    this.cb.onLevel(0);

    try {
      this.dc?.close();
    } catch {
      // ignore
    }

    this.dc = null;

    try {
      this.pc?.close();
    } catch {
      // ignore
    }

    this.pc = null;

    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }

    if (this.audioEl) {
      this.audioEl.srcObject = null;
      this.audioEl = null;
    }

    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.analyser = null;
    }

    if (!keepError) this.cb.onStatus('idle');
    this.cb.onClosed();
  }

  setMode(mode: VoiceMode, snapshot: VoiceAppSnapshot): void {
    this.mode = mode;
    this.pttHeld = false;
    this.syncTrackEnabled();
    this.sendSessionUpdate(snapshot, true);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncTrackEnabled();
  }

  setSpokenReplies(enabled: boolean, snapshot: VoiceAppSnapshot): void {
    this.spokenReplies = enabled;
    if (this.audioEl) this.audioEl.muted = !enabled;
    this.sendSessionUpdate(snapshot, true);
  }

  pttStart(): void {
    if (this.mode !== 'ptt' || this.closed) return;
    this.pttHeld = true;
    this.syncTrackEnabled();
    this.currentTranscript = '';
    this.currentAssistantText = '';
    this.cb.onTranscript('', false);
    this.cb.onAssistantText('');
    this.cb.onStatus('listening');
  }

  pttEnd(): void {
    if (this.mode !== 'ptt' || !this.pttHeld || this.closed) return;
    this.pttHeld = false;
    this.syncTrackEnabled();
    this.cb.onStatus('thinking');
    this.send({type: 'input_audio_buffer.commit'});
    this.send({type: 'response.create'});
  }

  updateSnapshot(snapshot: VoiceAppSnapshot): void {
    this.sendSessionUpdate(snapshot, false);
  }

  private syncTrackEnabled(): void {
    if (!this.stream) return;
    const enabled =
      !this.muted &&
      (this.mode === 'vad' || (this.mode === 'ptt' && this.pttHeld));

    for (const track of this.stream.getAudioTracks()) {
      track.enabled = enabled;
    }
  }

  private sendSessionUpdate(snapshot: VoiceAppSnapshot, force: boolean): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    const instructions = buildVoiceInstructions(snapshot);
    if (!force && instructions === this.lastInstructions) return;
    this.lastInstructions = instructions;

    const session: Record<string, unknown> = {
      type: 'realtime',
      instructions,
      tools: VOICE_TOOLS,
      tool_choice: 'auto',
      output_modalities: this.spokenReplies ? ['audio'] : ['text'],
      audio: {
        input: {
          transcription: {
            model: 'gpt-4o-mini-transcribe',
          },
          turn_detection:
            this.mode === 'vad'
              ? {
                  type: 'semantic_vad',
                  eagerness: 'high',
                }
              : null,
        },
        ...(this.spokenReplies ? {output: {voice: 'marin'}} : {}),
      },
    };

    this.send({type: 'session.update', session});
  }

  private send(payload: Record<string, unknown>): void {
    if (!this.dc || this.dc.readyState !== 'open') return;

    try {
      this.dc.send(JSON.stringify(payload));
    } catch {
      // Ignore send errors on closing channel.
    }
  }

  private handleEvent(ev: RealtimeServerEvent): void {
    switch (ev.type) {
      case 'input_audio_buffer.speech_started':
        this.currentTranscript = '';
        this.currentAssistantText = '';
        this.cb.onTranscript('', false);
        this.cb.onAssistantText('');
        this.cb.onStatus('listening');
        break;

      case 'input_audio_buffer.speech_stopped':
        this.cb.onStatus('thinking');
        break;

      case 'conversation.item.input_audio_transcription.delta':
        if (ev.delta) {
          this.currentTranscript += ev.delta;
          this.cb.onTranscript(this.currentTranscript, false);
        }

        break;

      case 'conversation.item.input_audio_transcription.completed':
        if (typeof ev.transcript === 'string') {
          this.currentTranscript = ev.transcript.trim();
          this.cb.onTranscript(this.currentTranscript, true);
        }

        break;

      case 'response.created':
        this.responseInFlight = true;
        this.currentAssistantText = '';
        break;

      case 'response.output_text.delta':
      case 'response.output_audio_transcript.delta':
        if (ev.delta) {
          this.currentAssistantText += ev.delta;
          this.cb.onAssistantText(this.currentAssistantText);
          this.cb.onStatus('speaking');
        }

        break;

      case 'response.function_call_arguments.done':
        if (ev.call_id && ev.name) {
          void this.runToolCall(ev.call_id, ev.name, ev.arguments ?? '{}');
        }

        break;

      case 'response.done':
        this.responseInFlight = false;
        this.flushFollowupIfReady();

        if (
          !this.responseInFlight &&
          this.pendingToolOutputs === 0 &&
          !this.closed
        ) {
          this.cb.onStatus('listening');
        }

        break;

      case 'error': {
        const msg = ev.error?.message;

        // Ignore benign "buffer too small" on accidental short PTT taps.
        if (msg && /buffer.*small|empty/i.test(msg)) {
          this.cb.onStatus('listening');
          break;
        }

        if (msg) this.cb.onError(msg);
        break;
      }

      default:
        break;
    }
  }

  private async runToolCall(
    callId: string,
    name: string,
    rawArguments: string,
  ): Promise<void> {
    this.pendingToolOutputs++;
    this.cb.onStatus('thinking');

    let parsedArgs: Record<string, unknown> = {};

    try {
      const parsed = JSON.parse(rawArguments || '{}');

      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedArgs = parsed as Record<string, unknown>;
      }
    } catch {
      parsedArgs = {};
    }

    let result: VoiceToolResult;

    try {
      result = await this.cb.onToolCall(name, parsedArgs);
    } catch (err) {
      result = {
        ok: false,
        summary: err instanceof Error ? err.message : `Failed to run ${name}`,
      };
    }

    this.pendingToolOutputs = Math.max(0, this.pendingToolOutputs - 1);
    if (this.closed) return;

    this.send({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: callId,
        output: JSON.stringify(result),
      },
    });

    this.needsFollowupResponse = true;
    this.flushFollowupIfReady();
  }

  private flushFollowupIfReady(): void {
    if (
      this.closed ||
      !this.needsFollowupResponse ||
      this.responseInFlight ||
      this.pendingToolOutputs > 0
    )
      return;
    this.needsFollowupResponse = false;
    this.send({type: 'response.create'});
  }

  private startMeter(stream: MediaStream): void {
    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);
      this.audioCtx = ctx;
      this.analyser = analyser;

      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = (now: number) => {
        if (this.closed || !this.analyser) return;
        this.levelRaf = requestAnimationFrame(tick);
        if (now - this.lastLevelAt < 50) return;
        this.lastLevelAt = now;

        const active =
          !this.muted &&
          (this.mode === 'vad' || (this.mode === 'ptt' && this.pttHeld));

        if (!active) {
          this.cb.onLevel(0);

          return;
        }

        this.analyser.getByteTimeDomainData(data);
        let sum = 0;

        for (let i = 0; i < data.length; i++) {
          const v = (data[i]! - 128) / 128;
          sum += v * v;
        }

        const rms = Math.sqrt(sum / data.length);
        this.cb.onLevel(Math.min(1, rms * 4.5));
      };

      this.levelRaf = requestAnimationFrame(tick);
    } catch {
      // Audio meter is purely visual; ignore if AudioContext is unavailable.
    }
  }
}
