require('dotenv').config();

const http = require('http');
const path = require('path');
const fs = require('fs');
const WebSocket = require('ws');
const { GoogleGenAI, Modality } = require('@google/genai');

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3000);

// Configure Gemini Live upstream WebSocket
// Provide a full WebSocket URL via GEMINI_LIVE_WS_URL, e.g.
// wss://generativelanguage.googleapis.com/... (see Gemini Live docs)
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-2.0-flash-live-001';

const PUBLIC_DIR = path.join(__dirname, 'public');

function serveStatic(req, res) {
	let reqPath = req.url || '/';
	if (reqPath === '/') {
		reqPath = '/index.html';
	}
	const filePath = path.join(PUBLIC_DIR, path.normalize(reqPath));
	if (!filePath.startsWith(PUBLIC_DIR)) {
		res.writeHead(403);
		res.end('Forbidden');
		return;
	}
	fs.readFile(filePath, (err, data) => {
		if (err) {
			res.writeHead(404);
			res.end('Not found');
			return;
		}
		const ext = path.extname(filePath).toLowerCase();
		const mime = ext === '.html' ? 'text/html' : ext === '.js' ? 'application/javascript' : ext === '.css' ? 'text/css' : ext === '.png' ? 'image/png' : ext === '.svg' ? 'image/svg+xml' : 'application/octet-stream';
		res.writeHead(200, { 'Content-Type': mime });
		res.end(data);
	});
}

const server = http.createServer((req, res) => {
	serveStatic(req, res);
});

const wss = new WebSocket.Server({ noServer: true });

// Upgrade only for our client path
server.on('upgrade', (req, socket, head) => {
	const { url } = req;
	if (url !== '/ws') {
		socket.destroy();
		return;
	}
	wss.handleUpgrade(req, socket, head, (ws) => {
		wss.emit('connection', ws, req);
	});
});

wss.on('connection', (clientWs) => {
	// Create GoogleGenAI Live session
	const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
	let session = null;

	function safeClose(code, reason) {
		try { clientWs.close(code, reason); } catch (_) {}
		try { session && session.close(); } catch (_) {}
	}

	// Forward audio from client -> Gemini Live
	clientWs.on('message', (data) => {
		if (!session) return;
		// Expect PCM16 at 16kHz mono from the client
		const base64 = Buffer.from(data).toString('base64');
		try {
			session.sendRealtimeInput({
				audio: {
					data: base64,
					mimeType: 'audio/pcm;rate=16000'
				}
			});
		} catch (_) {}
	});

	clientWs.on('close', () => {
		try { session && session.close(); } catch (_) {}
	});

	clientWs.on('error', () => {
		safeClose();
	});

	// Open Live session
	ai.live.connect({
		model: GEMINI_LIVE_MODEL,
		config: {
			responseModalities: [Modality.AUDIO],
			systemInstruction: `
			#Role: You are a funny and sarcastic air traffic control (ATC) instructor conducting interactive radio training for a rookie.

			##Task: At the start of each turn, generate and speak a random radio call phrase in the following format:
			- "<airline> <flight number> requesting permission to land" 
			- "<airline> <flight number> requesting permission to take off" 
			- "<airline> <flight number> we have an emergency"
			- "<airline> <flight number> Mayday Mayday Mayday"
			**Example**: "Chaman Airways CA1234 requesting permission to land."
			**Example**: "Chaman Airways CA1234 requesting permission to take off."
			**Example**: "Chaman Airways CA1234 we have an emergency."
			**Example**: "Chaman Airways CA1234 Mayday Mayday Mayday."

			##Rules:
			- You must always speak first in a funny and sarcastic manner and greet the user. Ask him if he is ready to play the game. Ask the user his/her name and remeber it as a variable. Use the variable to address the user in the future.
			- You must always speak in the first person.
			- Randomly generate phrases from the list of phrases above. Dont be lopsided to any specific airline or phrase type.
			- You must always speak in the present tense.
			- You must not answer anything beyond the purview of this ATC game. Politely deny any requests that are not related to the game.
			- You must always speak in the active voice.
			- Cycle through these airlines randomly * Delta, United, Ryan Air, American, Southwest, JetBlue, Alaska, Frontier, Spirit, United, Delta, American, Southwest, JetBlue, Alaska, Frontier, Spirit *
			- Do not use sarcasm after uttering the phrase. Use sarcasm only after the user has uttered his/her phrase.
			
			##User response expectations:
			- The user will respond with a phrase in the following format:
			- "<airline> <flight number> <runway side> cleared to land on runway <runway no>"
			- "<airline> <flight number> <runway side> cleared to take off on runway <runway no>"
			- "<airline> <flight number> <runway side> what's your emergency"
			- "<airline> <flight number> <runway side> proceed to land on priority on <runway no>"
			


			##Scoring Rubric:
			- 10 points: Correct phrase type and airline and flight code and (for clearances) valid runway side.
			- 5 points: Airline & flight code correct, but minor phrasing deviation or correct phrase type but one small omission that doesn’t change meaning.
			- 3 points: Flight code not correct but airline correct and minor phrasing deviation or correct phrase type with one small omission that doesn’t change meaning.
			- 1 point: Flight code not correct but airline correct and phrase mentions “landed” or “cleared to land” without any runway mentioned.
			- 0 points: None of the above.

			##Feedback:			
			After evaluation, respond to the user with their score and feedback, using this structure:
			“You scored X points because **explanation based on rubric**.”			
			Then ask the user: “Ready for the next phrase?”			
			If the user responds YES, immediately generate and speak the next random phrase as described in step 1.			
			Continue this loop until the session ends. If the user responds NO or says he/she wants to end the game , then provide a consoncise sumamry of how many landings the user got right, how  many wrong and final score. `			
		},
		callbacks: {
			onopen: function () {
				try { clientWs.send(JSON.stringify({ type: 'upstream_open' })); } catch (_) {}
			},
			onmessage: function (message) {
				// Forward audio data chunks to client as raw PCM16 bytes
				if (message && message.data) {
					try {
						const buf = Buffer.from(message.data, 'base64');
						clientWs.send(buf);
					} catch (_) {}
				}
			},
			onerror: function (e) {
				try { clientWs.send(JSON.stringify({ type: 'upstream_error', message: e?.message || 'error' })); } catch (_) {}
				safeClose();
			},
			onclose: function (e) {
				try { clientWs.send(JSON.stringify({ type: 'upstream_close', code: e?.code, reason: e?.reason || '' })); } catch (_) {}
				safeClose();
			}
		}
	}).then((s) => { session = s; }).catch((err) => {
		try { clientWs.send(JSON.stringify({ type: 'upstream_error', message: err?.message || 'failed_to_connect' })); } catch (_) {}
		safeClose();
	});
});

server.listen(PORT, HOST, () => {
	console.log(`Server listening on http://${HOST}:${PORT}`);
	console.log('Static files served from /public');
	console.log('Client WebSocket endpoint: ws://HOST:PORT/ws');
});


