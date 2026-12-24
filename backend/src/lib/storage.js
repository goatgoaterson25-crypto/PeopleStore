import { put, get } from '@vercel/blob';
import { Readable } from 'node:stream';

export async function ensureBucket() {}

export async function uploadApk(objectName, buffer, size) {
  await put(objectName, buffer, {
    access: 'private',
    addRandomSuffix: false,
    contentType: 'application/vnd.android.package-archive'
  });
  return objectName;
}

export async function getApkStream(objectName) {
  const result = await get(objectName, { access: 'private' });
  if (!result || result.statusCode !== 200) {
    throw Object.assign(new Error('APK not found'), { status: 404 });
  }
  return Readable.fromWeb(result.stream);
}
