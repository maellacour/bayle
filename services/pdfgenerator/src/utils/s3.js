import { Crypto, logger } from '@bayle/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3';
import fs from 'fs-extra';

// Backblaze B2 endpoints carry their region: s3.<region>.backblazeb2.com
const B2_ENDPOINT_REGION = /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/;

function _initS3(b2Config) {
  // the settings accept a bare host name, the v3 client needs a URL
  const endpoint = /^https?:\/\//.test(b2Config.endpoint)
    ? b2Config.endpoint
    : `https://${b2Config.endpoint}`;
  const region =
    new URL(endpoint).hostname.match(B2_ENDPOINT_REGION)?.[1] || 'us-east-1';

  return new S3Client({
    endpoint,
    region,
    credentials: {
      accessKeyId: Crypto.decrypt(b2Config.keyId),
      secretAccessKey: Crypto.decrypt(b2Config.applicationKey)
    },
    // the SDK adds CRC32 checksums by default, which B2 has rejected: only
    // send them where the S3 API requires them
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED'
  });
}

export function isEnabled(b2Config) {
  return !!(
    b2Config?.keyId &&
    b2Config?.applicationKey &&
    b2Config?.endpoint &&
    b2Config?.bucket
  );
}

export async function downloadFile(b2Config, url) {
  logger.debug(`download ${url} from s3`);
  const s3 = _initS3(b2Config);
  const { Body } = await s3.send(
    new GetObjectCommand({ Bucket: b2Config.bucket, Key: url })
  );
  return Body;
}

export async function uploadFile(b2Config, { file, fileName, url }) {
  logger.debug(`upload ${url} to s3`);
  const s3 = _initS3(b2Config);
  const data = await s3.send(
    new PutObjectCommand({
      Bucket: b2Config.bucket,
      Key: url,
      Body: fs.createReadStream(file.path),
      // a stream body needs its length to be signed and sent
      ContentLength: fs.statSync(file.path).size
    })
  );
  return { fileName, key: url, versionId: data.VersionId };
}

// One request per object: DeleteObjects requires a checksum, which B2 may
// reject (see _initS3), while DeleteObject does not.
export async function deleteFiles(b2Config, urlsIds) {
  logger.debug(`delete ${JSON.stringify(urlsIds)} from s3`);
  const s3 = _initS3(b2Config);
  try {
    return await Promise.all(
      urlsIds.map(({ url, versionId }) =>
        s3.send(
          new DeleteObjectCommand({
            Bucket: b2Config.bucket,
            Key: url,
            VersionId: versionId
          })
        )
      )
    );
  } catch (error) {
    logger.error(error);
    throw error;
  }
}
