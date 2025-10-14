(() => {
	const micButton = document.getElementById('micButton');
	const statusEl = document.getElementById('status');

	let audioContext = null;
	let mediaStream = null;
	let processor = null;
	let sourceNode = null;
	let socket = null;
	let playingAudioContext = null;
	let playCursor = 0; // running playback timeline in seconds

	function setStatus(text) {
		statusEl.textContent = text;
	}

	function startWebSocket() {
		return new Promise((resolve, reject) => {
			socket = new WebSocket(`${location.origin.replace('http', 'ws')}/ws`);
			socket.binaryType = 'arraybuffer';
			socket.onopen = () => resolve();
			socket.onerror = (err) => reject(err);
			socket.onmessage = async (event) => {
				// Expect either JSON control messages or raw PCM16 (24kHz) audio bytes.
				if (typeof event.data === 'string') {
					try { const msg = JSON.parse(event.data); if (msg.type) setStatus(`Upstream: ${msg.type}`); } catch (_) {}
					return;
				}
				const arrayBuffer = event.data;
				try {
					if (!playingAudioContext) {
						playingAudioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 });
						playCursor = playingAudioContext.currentTime + 0.05; // small priming offset
					}
					// Convert PCM16 -> Float32 and play
					const int16 = new Int16Array(arrayBuffer);
					const float32 = new Float32Array(int16.length);
					for (let i = 0; i < int16.length; i++) float32[i] = Math.max(-1, Math.min(1, int16[i] / 32768));
					const audioBuffer = playingAudioContext.createBuffer(1, float32.length, 24000);
					audioBuffer.getChannelData(0).set(float32);
					const node = playingAudioContext.createBufferSource();
					node.buffer = audioBuffer;
					node.connect(playingAudioContext.destination);
					const startAt = Math.max(playingAudioContext.currentTime + 0.02, playCursor);
					node.start(startAt);
					playCursor = startAt + (float32.length / 24000);
				} catch (_) {
					// Drop chunk if cannot decode
				}
			};
		});
	}

	function startCapture() {
		return new Promise(async (resolve, reject) => {
			try {
				mediaStream = await navigator.mediaDevices.getUserMedia({
					audio: {
						channelCount: 1,
						echoCancellation: true,
						noiseSuppression: true,
						autoGainControl: false,
						sampleRate: 16000
					}
				});
				audioContext = new (window.AudioContext || window.webkitAudioContext)();
				sourceNode = audioContext.createMediaStreamSource(mediaStream);
				processor = audioContext.createScriptProcessor(4096, 1, 1);
				processor.onaudioprocess = (e) => {
					if (!socket || socket.readyState !== WebSocket.OPEN) return;
					const input = e.inputBuffer.getChannelData(0);
					const srcRate = audioContext.sampleRate || 48000;
					const resampled = resampleTo16k(input, srcRate);
					const pcm16 = floatToPCM16(resampled);
					socket.send(pcm16.buffer);
				};
				sourceNode.connect(processor);
				// Avoid audible monitor path to reduce feedback
				const mute = audioContext.createGain();
				mute.gain.value = 0.0;
				processor.connect(mute);
				mute.connect(audioContext.destination);
				resolve();
			} catch (err) { reject(err); }
		});
	}

	async function start() {
		try {
			setStatus('Connecting...');
			await startWebSocket();
			setStatus('Starting mic...');
			await startCapture();
			micButton.setAttribute('aria-pressed', 'true');
			setStatus('Streaming audio...');
		} catch (err) {
			setStatus('Error starting');
			stop();
		}
	}

	function stop() {
		try { if (processor) processor.disconnect(); } catch(_){}
		try { if (sourceNode) sourceNode.disconnect(); } catch(_){}
		try { if (audioContext) audioContext.close(); } catch(_){}
		try { if (mediaStream) mediaStream.getTracks().forEach(t => t.stop()); } catch(_){}
		try { if (socket && socket.readyState === WebSocket.OPEN) socket.close(); } catch(_){}
		processor = null; sourceNode = null; audioContext = null; mediaStream = null; socket = null;
		micButton.setAttribute('aria-pressed', 'false');
		setStatus('Idle');
	}

	micButton.addEventListener('click', () => {
		const active = micButton.getAttribute('aria-pressed') === 'true';
		if (!active) start(); else stop();
	});
})();

// Helpers
function floatToPCM16(float32) {
	const out = new Int16Array(float32.length);
	for (let i = 0; i < float32.length; i++) {
		let s = Math.max(-1, Math.min(1, float32[i]));
		out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
	}
	return out;
}

function resampleTo16k(input, srcRate) {
	if (srcRate === 16000) return input.slice(0);
	const ratio = srcRate / 16000;
	const outLen = Math.floor(input.length / ratio);
	const out = new Float32Array(outLen);
	for (let i = 0; i < outLen; i++) {
		const srcPos = i * ratio;
		const i0 = Math.floor(srcPos);
		const frac = srcPos - i0;
		const s0 = input[i0] || 0;
		const s1 = input[i0 + 1] || s0;
		out[i] = s0 + (s1 - s0) * frac;
	}
	return out;
}