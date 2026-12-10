import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import net from 'net';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { env } from './env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let spawnedMongod = null;

function isPortOpen(host, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, host);
  });
}

async function waitForPort(host, port, retries = 60, delayMs = 300) {
  for (let i = 0; i < retries; i += 1) {
    if (await isPortOpen(host, port)) return true;
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return false;
}

function resolveMongodBinary() {
  if (env.mongodPath && fs.existsSync(env.mongodPath)) {
    return env.mongodPath;
  }
  const commonPaths = [
    'C:\\Program Files\\MongoDB\\Server\\8.3\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe'
  ];
  for (const candidate of commonPaths) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'mongod';
}

async function startLocalMongod() {
  const dbDir = path.resolve(__dirname, '../../data/db');
  fs.mkdirSync(dbDir, { recursive: true });
  const mongodBin = resolveMongodBinary();
  console.log(`[DB] Local MongoDB not listening on 27017. Booting local mongod (${mongodBin})...`);

  spawnedMongod = spawn(
    mongodBin,
    ['--dbpath', dbDir, '--port', '27017', '--bind_ip', '127.0.0.1'],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
  );

  const readyByStdout = new Promise((resolve) => {
    spawnedMongod.stdout?.on('data', (chunk) => {
      if (chunk.toString().includes('Waiting for connections')) {
        resolve(true);
      }
    });
    spawnedMongod.on('error', (err) => {
      console.error(`[DB] Failed to start local mongod: ${err.message}`);
      resolve(false);
    });
    spawnedMongod.on('exit', () => resolve(false));
  });

  const ready = await Promise.race([
    readyByStdout,
    waitForPort('127.0.0.1', 27017)
  ]);

  if (!ready) {
    throw new Error('Timed out waiting for local mongod on 127.0.0.1:27017');
  }
  console.log('[DB] Local mongod is ready on 127.0.0.1:27017');
}

export async function connectDB() {
  if (mongoose.connection.readyState === 1) {
    return;
  }

  const isLocalDefault = env.mongoUri.includes('127.0.0.1:27017') || env.mongoUri.includes('localhost:27017');

  if (isLocalDefault) {
    if (process.env.VERCEL) {
      throw new Error('MONGO_URI is not configured in Vercel Environment Variables. Local 127.0.0.1 MongoDB cannot run on Vercel.');
    }
    const listening = await isPortOpen('127.0.0.1', 27017);
    if (!listening) {
      await startLocalMongod();
    }
  }

  await mongoose.connect(env.mongoUri, {
    serverSelectionTimeoutMS: 8000
  });
  console.log(`[DB] Connected to MongoDB: ${mongoose.connection.name}`);
}

export async function disconnectDB() {
  await mongoose.disconnect();
  if (spawnedMongod && !spawnedMongod.killed) {
    spawnedMongod.kill('SIGTERM');
    spawnedMongod = null;
  }
}
