'use strict';

/**
 * Precision Arches Lab — scan file uploads (Vercel Blob client uploads).
 *
 * Files go straight from the browser to Vercel Blob storage; this function only hands out a
 * short-lived upload permission after checking the file name. That avoids Vercel's ~4.5 MB
 * request limit and Gmail's 25 MB attachment limit: the order email links to the files instead.
 *
 * Environment variable: BLOB_READ_WRITE_TOKEN — added automatically when you create a Blob store
 * in Vercel (Storage → Create → Blob) and connect it to this project.
 */

const { handleUpload } = require('@vercel/blob/client');

const ALLOWED_EXT = /\.(stl|ply|obj|3mf|dcm|dicom|zip|pdf|jpe?g|png|heic|webp)$/i;
const MAX_BYTES = 250 * 1024 * 1024; // 250 MB per file

function send(res, code, payload) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { error: 'Method not allowed.' });
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    console.error('[upload] BLOB_READ_WRITE_TOKEN is not set');
    return send(res, 500, { error: 'File uploads are not set up yet.' });
  }

  try {
    const json = await handleUpload({
      body: req.body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith('cases/') || !ALLOWED_EXT.test(pathname)) {
          throw new Error('This file type is not accepted. Use STL, PLY, OBJ, 3MF, DCM, ZIP, PDF or images.');
        }
        return {
          maximumSizeInBytes: MAX_BYTES,
          addRandomSuffix: true, // makes every file link unguessable
          validUntil: Date.now() + 60 * 60 * 1000,
        };
      },
    });
    return send(res, 200, json);
  } catch (err) {
    return send(res, 400, { error: (err && err.message) || 'Upload failed.' });
  }
};
