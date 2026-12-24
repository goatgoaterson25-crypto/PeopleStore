import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { PrismaClient } from '@prisma/client';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { uploadApk, getApkStream } from '../lib/storage.js';
import { head, issueSignedToken, presignUrl } from '@vercel/blob';
import { v4 as uuid } from 'uuid';

const prisma = new PrismaClient();
const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
});

const APK_MIME = 'application/vnd.android.package-archive';
const MAX_APK_SIZE = 100 * 1024 * 1024;

function slugify(name) {
  return name.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

const completeListing = {
  apkObject: { not: null },
  apkSize: { gt: 0 },
  iconUrl: { not: null },
};

async function ownedApp(req, res) {
  const app = await prisma.app.findUnique({ where: { id: req.params.id } });
  if (!app) {
    res.status(404).json({ error: 'App not found' });
    return null;
  }
  if (app.developerId !== req.user.id && req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Not your app' });
    return null;
  }
  return app;
}

router.get('/', async (req, res, next) => {
  try {
    const { q, category } = req.query;
    const where = {
      status: 'APPROVED',
      ...completeListing,
    };
    if (category) where.category = String(category);
    if (q) {
      where.OR = [
        { name: { contains: String(q), mode: 'insensitive' } },
        { description: { contains: String(q), mode: 'insensitive' } },
      ];
    }
    const apps = await prisma.app.findMany({
      where,
      orderBy: { downloads: 'desc' },
      include: { developer: { select: { id: true, name: true } } },
    });
    res.json(apps);
  } catch (e) {
    next(e);
  }
});

router.get('/me/list', requireAuth, requireRole('DEVELOPER', 'ADMIN'), async (req, res, next) => {
  try {
    const apps = await prisma.app.findMany({
      where: { developerId: req.user.id },
      orderBy: { updatedAt: 'desc' },
    });
    res.json(apps);
  } catch (e) {
    next(e);
  }
});

router.get('/:slug', async (req, res, next) => {
  try {
    const app = await prisma.app.findFirst({
      where: { slug: req.params.slug, status: 'APPROVED', ...completeListing },
      include: { developer: { select: { id: true, name: true } } },
    });
    if (!app) return res.status(404).json({ error: 'App not found' });
    res.json(app);
  } catch (e) {
    next(e);
  }
});

const createSchema = z.object({
  name: z.string().min(2),
  description: z.string().min(10),
  category: z.string().min(2),
  version: z.string().min(1),
  packageName: z.string().optional(),
  iconUrl: z.string().min(1).max(100000)
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/),
});

router.post('/', requireAuth, requireRole('DEVELOPER', 'ADMIN'), async (req, res, next) => {
  try {
    const body = createSchema.parse(req.body);
    let slug = slugify(body.name);
    const existing = await prisma.app.findUnique({ where: { slug } });
    if (existing) slug = `${slug}-${uuid().slice(0, 6)}`;

    const app = await prisma.app.create({
      data: {
        ...body,
        slug,
        status: 'DRAFT',
        developerId: req.user.id,
      },
    });
    res.status(201).json(app);
  } catch (e) {
    next(e);
  }
});

/*
 * Create a short-lived, private Blob upload URL.
 * The APK bytes never pass through this Vercel Function.
 */
router.post(
  '/:id/upload-url',
  requireAuth,
  requireRole('DEVELOPER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const app = await ownedApp(req, res);
      if (!app) return;
      if (app.status === 'APPROVED') {
        return res.status(409).json({ error: 'Approved listings cannot be replaced through this upload.' });
      }

      const size = Number(req.body?.size);
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_APK_SIZE) {
        return res.status(400).json({ error: 'APK must be between 1 byte and 100 MB.' });
      }

      const pathname = `${app.id}/${app.version || '1.0.0'}-${uuid()}.apk`;
      const validUntil = Date.now() + 10 * 60 * 1000;

      const token = await issueSignedToken({
        pathname,
        operations: ['put'],
        allowedContentTypes: [APK_MIME],
        maximumSizeInBytes: MAX_APK_SIZE,
        validUntil,
      });

      const signed = await presignUrl(token, {
        operation: 'put',
        pathname,
        access: 'private',
        allowedContentTypes: [APK_MIME],
        maximumSizeInBytes: MAX_APK_SIZE,
        validUntil,
      });

      res.json({
        pathname,
        uploadUrl: signed.presignedUrl,
        contentType: APK_MIME,
        expiresAt: validUntil,
      });
    } catch (e) {
      next(e);
    }
  },
);

/*
 * Verify the private Blob object before changing the listing to PENDING.
 * Repeated completion requests are safe to retry.
 */
router.post(
  '/:id/upload-complete',
  requireAuth,
  requireRole('DEVELOPER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const app = await ownedApp(req, res);
      if (!app) return;
      if (app.status === 'APPROVED') {
        return res.status(409).json({ error: 'Approved listings cannot be replaced through this upload.' });
      }

      const pathname = req.body?.pathname;
      if (
        typeof pathname !== 'string' ||
        !pathname.startsWith(`${app.id}/`) ||
        !pathname.endsWith('.apk')
      ) {
        return res.status(400).json({ error: 'Invalid upload reference.' });
      }

      const blob = await head(pathname, { access: 'private' });
      if (!blob || !Number.isSafeInteger(blob.size) ||
          blob.size < 1 || blob.size > MAX_APK_SIZE) {
        return res.status(400).json({ error: 'Uploaded APK is missing or has an invalid size.' });
      }

      const updated = await prisma.app.update({
        where: { id: app.id },
        data: {
          apkObject: pathname,
          apkSize: blob.size,
          status: 'PENDING',
        },
      });

      res.json(updated);
    } catch (e) {
      next(e);
    }
  },
);

/* Legacy small-file upload remains available for compatibility. */
router.post(
  '/:id/upload',
  requireAuth,
  requireRole('DEVELOPER', 'ADMIN'),
  upload.single('apk'),
  async (req, res, next) => {
    try {
      const app = await ownedApp(req, res);
      if (!app) return;
      if (!req.file) return res.status(400).json({ error: 'APK file required' });

      const buf = req.file.buffer;
      const isZip = buf.length > 4 &&
        buf[0] === 0x50 && buf[1] === 0x4b &&
        buf[2] === 0x03 && buf[3] === 0x04;
      if (!isZip || !buf.includes('AndroidManifest.xml')) {
        return res.status(400).json({ error: 'Invalid APK file' });
      }

      const objectName = `${app.id}/${app.version || '1.0.0'}-${uuid()}.apk`;
      await uploadApk(objectName, buf, req.file.size);

      const updated = await prisma.app.update({
        where: { id: app.id },
        data: {
          apkObject: objectName,
          apkSize: req.file.size,
          status: 'PENDING',
        },
      });
      res.json(updated);
    } catch (e) {
      next(e);
    }
  },
);

router.get('/:id/download', async (req, res, next) => {
  try {
    const app = await prisma.app.findUnique({ where: { id: req.params.id } });
    if (!app?.apkObject) return res.status(404).json({ error: 'No APK' });
    if (app.status !== 'APPROVED') {
      return res.status(403).json({ error: 'App not approved for download' });
    }

    await prisma.app.update({
      where: { id: app.id },
      data: { downloads: { increment: 1 } },
    });

    const stream = await getApkStream(app.apkObject);
    res.setHeader('Content-Type', APK_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${app.slug}.apk"`);
    stream.pipe(res);
  } catch (e) {
    next(e);
  }
});

export default router;
