import { useCallback, useEffect, useRef, useState } from 'react';

interface UseVoiceChatOptions {
  wsRef: React.RefObject<WebSocket | null>;
  myUid: string;
  seats: Array<{ uid: string; voiceActive?: boolean; isBot?: boolean }>;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function useVoiceChat({ wsRef, myUid }: UseVoiceChatOptions) {
  const [inVoice, setInVoice] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [connectedPeers, setConnectedPeers] = useState<string[]>([]);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const analyserIntervalRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const inVoiceRef = useRef(false);
  inVoiceRef.current = inVoice;

  const closePeer = useCallback((peerUid: string) => {
    const pc = peersRef.current.get(peerUid);
    if (pc) {
      pc.close();
      peersRef.current.delete(peerUid);
    }
    const audioEl = audioElsRef.current.get(peerUid);
    if (audioEl) {
      audioEl.srcObject = null;
      audioEl.remove();
      audioElsRef.current.delete(peerUid);
    }
    setConnectedPeers(Array.from(peersRef.current.keys()));
  }, []);

  const createPeerConnection = useCallback(
    (peerUid: string): RTCPeerConnection => {
      const existing = peersRef.current.get(peerUid);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      peersRef.current.set(peerUid, pc);

      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }

      pc.onicecandidate = (event) => {
        if (event.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'rtc_ice_candidate',
              targetUid: peerUid,
              payload: event.candidate,
            }),
          );
        }
      };

      pc.ontrack = (event) => {
        const stream = event.streams[0];
        if (!stream) return;
        let audioEl = audioElsRef.current.get(peerUid);
        if (!audioEl) {
          audioEl = document.createElement('audio');
          audioEl.autoplay = true;
          audioEl.setAttribute('playsinline', 'true');
          document.body.appendChild(audioEl);
          audioElsRef.current.set(peerUid, audioEl);
        }
        audioEl.srcObject = stream;
        audioEl.play().catch(() => {
          // ignore autoplay restriction until interaction
        });
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          closePeer(peerUid);
        }
      };

      setConnectedPeers(Array.from(peersRef.current.keys()));
      return pc;
    },
    [wsRef, closePeer],
  );

  const leaveVoice = useCallback(() => {
    if (analyserIntervalRef.current) {
      window.clearInterval(analyserIntervalRef.current);
      analyserIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    for (const uid of Array.from(peersRef.current.keys())) {
      closePeer(uid);
    }
    if (inVoiceRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'voice_leave' }));
    }
    setInVoice(false);
    setMicMuted(false);
    setIsSpeaking(false);
  }, [closePeer, wsRef]);

  const joinVoice = useCallback(async () => {
    setVoiceError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError('Tu navegador no soporta chat de voz.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      localStreamRef.current = stream;
      setInVoice(true);
      setMicMuted(false);

      // Voice activity detection for speaking indicator
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyserIntervalRef.current = window.setInterval(() => {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          const trackEnabled = localStreamRef.current?.getAudioTracks()[0]?.enabled ?? false;
          setIsSpeaking(trackEnabled && avg > 14);
        }, 160);
      } catch {
        // ignore audio meter if blocked
      }

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'voice_join' }));
      }
    } catch {
      setVoiceError('Permiso de micrófono denegado o no disponible.');
    }
  }, [wsRef]);

  const toggleMicMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !micMuted;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    setMicMuted(nextMuted);
    if (nextMuted) setIsSpeaking(false);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'voice_mute', muted: nextMuted }));
    }
  }, [micMuted, wsRef]);

  const handleSignalMessage = useCallback(
    async (msg: any) => {
      if (!msg?.type) return;
      if (msg.type === 'voice_peer_joined' && inVoiceRef.current && msg.uid && msg.uid !== myUid) {
        const pc = createPeerConnection(msg.uid);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        wsRef.current?.send(
          JSON.stringify({
            type: 'rtc_offer',
            targetUid: msg.uid,
            payload: offer,
          }),
        );
      } else if (msg.type === 'voice_peer_left' && msg.uid) {
        closePeer(msg.uid);
      } else if (msg.type === 'rtc_offer' && inVoiceRef.current && msg.fromUid) {
        const pc = createPeerConnection(msg.fromUid);
        await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        wsRef.current?.send(
          JSON.stringify({
            type: 'rtc_answer',
            targetUid: msg.fromUid,
            payload: answer,
          }),
        );
      } else if (msg.type === 'rtc_answer' && msg.fromUid) {
        const pc = peersRef.current.get(msg.fromUid);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
        }
      } else if (msg.type === 'rtc_ice_candidate' && msg.fromUid && msg.payload) {
        const pc = peersRef.current.get(msg.fromUid);
        if (pc) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
        }
      }
    },
    [createPeerConnection, closePeer, myUid, wsRef],
  );

  useEffect(() => {
    return () => {
      leaveVoice();
    };
  }, [leaveVoice]);

  return {
    inVoice,
    micMuted,
    isSpeaking,
    voiceError,
    connectedPeers,
    joinVoice,
    leaveVoice,
    toggleMicMute,
    handleSignalMessage,
  };
}
