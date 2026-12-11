import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import pngjs from 'pngjs';
import {binariesDirectory, sha256} from './paths.mjs';

const {PNG} = pngjs;
export const fixedFrames = [0, 24, 47];
export const expectedVideo = {width: 320, height: 180, fps: 24, durationInFrames: 48};

function pixel(png, x, y) {
  const i = (y * png.width + x) * 4;
  return Array.from(png.data.subarray(i, i + 3));
}

const colors = {background: [19, 36, 58], mark: [57, 212, 164], shape: [231, 117, 50]};

function verifyFrame(png, frame, tolerance) {
  assert.equal(png.width, expectedVideo.width);
  assert.equal(png.height, expectedVideo.height);
  const shapeX = Math.round(24 + frame * 208 / 47);
  for (const [name, x, y, color] of [
    ['background', 4, 4, colors.background],
    ['local SVG', 26, 26, colors.mark],
    ['animated shape', shapeX + 32, 96, colors.shape],
    ['before shape', shapeX - 8, 96, colors.background],
    ['after shape', shapeX + 72, 96, colors.background],
  ]) {
    const actual = pixel(png, x, y);
    assert.ok(actual.every((component, i) => Math.abs(component - color[i]) <= tolerance), `Frame ${frame} ${name}: expected ${color} but got ${actual}`);
  }
}

export async function verifyPngs(output) {
  for (const frame of fixedFrames) {
    const player = PNG.sync.read(await readFile(join(output, `player-${frame}.png`)));
    const render = PNG.sync.read(await readFile(join(output, `render-${frame}.png`)));
    verifyFrame(player, frame, 0);
    verifyFrame(render, frame, 0);
    assert.ok(player.data.equals(render.data), `Player and renderer differ on frame ${frame}`);
  }
}

export async function verifyVideo(mp4, scratch) {
  const result = JSON.parse(execFileSync(join(binariesDirectory, 'ffprobe.exe'), [
    '-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', mp4,
  ], {encoding: 'utf8', windowsHide: true, timeout: 15_000}));
  assert.equal(result.streams.length, 1, 'silent fixture has exactly one video stream');
  const stream = result.streams[0];
  assert.equal(stream.codec_name, 'h264');
  assert.equal(stream.pix_fmt, 'yuv420p');
  assert.equal(stream.color_space, 'bt709');
  assert.equal(stream.width, expectedVideo.width);
  assert.equal(stream.height, expectedVideo.height);
  assert.equal(stream.avg_frame_rate, `${expectedVideo.fps}/1`);
  assert.equal(Number(stream.nb_read_frames), expectedVideo.durationInFrames);
  assert.equal(Number(result.format.duration), 2);
  for (const frame of fixedFrames) {
    const png = join(scratch, `decoded-${frame}.png`);
    execFileSync(join(binariesDirectory, 'ffmpeg.exe'), [
      '-v', 'error', '-i', mp4, '-vf', `trim=start_frame=${frame}`, '-frames:v', '1', '-y', png,
    ], {windowsHide: true, timeout: 15_000});
    verifyFrame(PNG.sync.read(await readFile(png)), frame, 8);
  }
  const bytes = await readFile(mp4);
  return {codec: stream.codec_name, pixFmt: stream.pix_fmt, colorSpace: stream.color_space, ...expectedVideo, duration: 2, bytes: bytes.length, sha256: sha256(bytes)};
}
