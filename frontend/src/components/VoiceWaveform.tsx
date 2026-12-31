import { useEffect, useRef } from 'react';

interface VoiceWaveformProps {
  active: boolean;
  stream: MediaStream | null;
}

export function VoiceWaveform({ active, stream }: VoiceWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const drawBaseline = () => {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();
    };

    if (!active || !stream) {
      drawBaseline();
      return;
    }

    const audioCtx = new AudioContext();
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    const source = audioCtx.createMediaStreamSource(stream);
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);

    let rafId = 0;
    const render = () => {
      analyser.getByteTimeDomainData(data);
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = '#22D3EE';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      const slice = width / data.length;
      for (let i = 0; i < data.length; i++) {
        const v = data[i] / 128.0;
        const y = (v * height) / 2;
        if (i === 0) ctx.moveTo(0, y);
        else ctx.lineTo(i * slice, y);
      }
      ctx.stroke();
      rafId = requestAnimationFrame(render);
    };
    render();

    return () => {
      cancelAnimationFrame(rafId);
      source.disconnect();
      void audioCtx.close();
    };
  }, [active, stream]);

  return (
    <canvas
      ref={canvasRef}
      width={640}
      height={72}
      className="waveform-canvas"
      aria-label={active ? 'Live microphone waveform' : 'Microphone idle baseline'}
    />
  );
}
