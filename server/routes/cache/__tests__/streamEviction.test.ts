/**
 * A cached image can be evicted between the existence check and the read.
 * The route must answer 404 instead of crashing on the read stream's 'error'.
 */

import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('../../../database/db', () => ({ getDb: vi.fn() }));
vi.mock('../../../db/integrationInstances', () => ({ getInstanceById: vi.fn() }));
vi.mock('../../../services/libraryImageCache', () => ({
    getOrFetchLargeImage: vi.fn(),
    getOrFetchLargeImageJellyfinEmby: vi.fn(),
    getLargeImagePath: vi.fn(),
    isLargeImageCached: vi.fn(),
}));
vi.mock('../../../integrations/plex/adapter', () => ({ PlexAdapter: vi.fn() }));
vi.mock('../../../integrations/jellyfin/adapter', () => ({ JellyfinAdapter: vi.fn() }));
vi.mock('../../../integrations/emby/adapter', () => ({ EmbyAdapter: vi.fn() }));
vi.mock('../../../integrations/utils', () => ({ toPluginInstance: vi.fn() }));

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framerr-cache-'));
const imagesDir = path.join(dataDir, 'cache', 'images');
const filename = 'tmdb_123_poster.jpg';
const filePath = path.join(imagesDir, filename);

let app: express.Express;

beforeAll(async () => {
    process.env.DATA_DIR = dataDir;
    fs.mkdirSync(imagesDir, { recursive: true });
    const { default: router } = await import('../index');
    app = express();
    app.use('/api/cache', router);
});

afterEach(() => {
    vi.restoreAllMocks();
});

afterAll(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
});

describe('GET /api/cache/images/:filename', () => {
    it('serves a cached image', async () => {
        fs.writeFileSync(filePath, 'jpeg-bytes');
        const res = await request(app).get(`/api/cache/images/${filename}`);
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('public, max-age=86400');
    });

    it('answers 404 when the image is evicted after the existence check', async () => {
        fs.writeFileSync(filePath, 'jpeg-bytes');
        const realExists = fs.existsSync;
        vi.spyOn(fs, 'existsSync').mockImplementation((p) => {
            const exists = realExists(p);
            if (p === filePath) fs.unlinkSync(filePath); // LRU cleanup wins the race
            return exists;
        });

        const res = await request(app).get(`/api/cache/images/${filename}`);
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Image not found' });
        expect(res.headers['cache-control']).toBeUndefined();
        expect(res.headers['content-type']).toMatch(/^application\/json/);
    });
});
