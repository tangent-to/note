/**
 * The save message to the `note serve` companion: the path names the file,
 * the content is what gets written. The caller once passed them the other way
 * round, and the companion refused the "path" (the whole notebook) as being
 * outside its directory, so the wire shape is pinned here.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const sent: string[] = [];

class FakeSocket {
  static OPEN = 1;
  static current: FakeSocket;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_url: string) {
    FakeSocket.current = this;
    queueMicrotask(() => this.onopen?.());
  }
  receive(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
  send(data: string) { sent.push(data); }
  close() {}
}

describe('saveThroughSync', () => {
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('location', { protocol: 'http:', host: 'localhost:4321' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('sends the path as the key and the content as the payload', async () => {
    const sync = await import('../serverSync');
    sync.connectSync({ onLoad: () => true, onConflict() {}, onSaved() {} });
    await Promise.resolve(); // the fake socket opens
    const ok = sync.saveThroughSync('guava/analysis.js', '// ---\n// title: x\n// ---\n', false);
    expect(ok).toBe(true);
    const msg = JSON.parse(sent.at(-1)!);
    expect(msg.type).toBe('save');
    expect(msg.path).toBe('guava/analysis.js');
    expect(msg.content).toBe('// ---\n// title: x\n// ---\n');
    expect(msg.force).toBe(false);
  });

  it('refuses a notebook where a path belongs', async () => {
    const sync = await import('../serverSync');
    sync.connectSync({ onLoad: () => true, onConflict() {}, onSaved() {} });
    await Promise.resolve();
    expect(() => sync.saveThroughSync('// ---\n// title: x\n', 'guava/analysis.js'))
      .toThrow(/expected a path first/);
  });

  it('uses the last accepted disk revision when saving after a disk change', async () => {
    const sync = await import('../serverSync');
    const onConflict = vi.fn();
    const connected = sync.connectSync({
      onLoad: (_path, content) => content !== 'rejected',
      onConflict,
      onSaved() {},
    });
    const socket = FakeSocket.current;
    socket.receive({ type: 'hello' });
    await connected;

    const path = 'analysis.js';
    socket.receive({ type: 'file', path, content: 'original', hash: 'original-hash' });
    socket.receive({ type: 'disk-change', path, content: 'rejected', hash: 'external-hash' });
    sync.saveThroughSync(path, 'local edits');
    expect(JSON.parse(sent.at(-1)!)).toMatchObject({ baseHash: 'original-hash', force: false });

    socket.receive({ type: 'conflict', path, content: 'rejected', hash: 'external-hash' });
    expect(onConflict).toHaveBeenCalledWith(path, 'rejected');

    socket.receive({ type: 'disk-change', path, content: 'accepted', hash: 'accepted-hash' });
    sync.saveThroughSync(path, 'edits based on accepted content');
    expect(JSON.parse(sent.at(-1)!)).toMatchObject({ baseHash: 'accepted-hash', force: false });
  });

  it('sends the stored base revision when saving a draft restored after reconnecting', async () => {
    const sync = await import('../serverSync');
    const connected = sync.connectSync({ onLoad: () => false, onConflict() {}, onSaved() {} });
    FakeSocket.current.receive({ type: 'hello' });
    await connected;
    sync.saveThroughSync('analysis.js', 'restored draft', false, false, 'stored-hash');
    expect(JSON.parse(sent.at(-1)!)).toMatchObject({ baseHash: 'stored-hash', force: false });
  });
});
