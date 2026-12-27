import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback)
const PASSWORD_HASH_BYTES = 64
const SESSION_TTL_SECONDS = 8 * 60 * 60

function failure(message) {
  const error = new Error(message)
  error.status = 503
  return error
}

async function tableRequest(config, path, options = {}) {
  let response
  try {
    response = await fetch(`${config.url}${path}`, {
      ...options,
      headers: {
        apikey: config.secretKey,
        authorization: `Bearer ${config.secretKey}`,
        'content-type': 'application/json',
        ...options.headers,
      },
    })
  } catch {
    throw failure('Could not reach the staff authentication database. Try again later.')
  }
  const text = await response.text()
  let data
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!response.ok) {
    throw failure(response.status === 404
      ? 'Apply the custom staff password/session migration before using mobile staff login.'
      : 'Could not complete the staff authentication database request.')
  }
  return data
}

export async function makePasswordCredential(password) {
  const salt = randomBytes(16)
  const hash = await scrypt(password, salt, PASSWORD_HASH_BYTES)
  return {
    password_salt: salt.toString('hex'),
    password_hash: hash.toString('hex'),
  }
}

export async function verifyPasswordCredential(password, credential) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return false
  }
  const validCredential = /^[0-9a-f]{32}$/.test(credential?.password_salt || '') &&
    /^[0-9a-f]{128}$/.test(credential?.password_hash || '')
  const salt = validCredential ? Buffer.from(credential.password_salt, 'hex') : Buffer.alloc(16)
  const expected = validCredential ? Buffer.from(credential.password_hash, 'hex') : Buffer.alloc(PASSWORD_HASH_BYTES)
  const actual = await scrypt(password, salt, PASSWORD_HASH_BYTES)
  return validCredential && timingSafeEqual(actual, expected)
}

export async function saveStaffPassword(config, actorId, userId, password) {
  const credential = await makePasswordCredential(password)
  await tableRequest(config, '/rest/v1/rpc/set_staff_custom_password', {
    method: 'POST',
    body: JSON.stringify({
      p_actor: actorId,
      p_staff_user_id: userId,
      p_password_salt: credential.password_salt,
      p_password_hash: credential.password_hash,
    }),
  })
}

export async function getStaffPasswordCredential(config, userId) {
  const query = new URLSearchParams({
    select: 'password_salt,password_hash',
    user_id: `eq.${userId}`,
    limit: '1',
  })
  const [credential] = await tableRequest(config, `/rest/v1/staff_login_credentials?${query}`)
  return credential || null
}

function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

export function isCustomStaffSessionToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token)
}

export async function createStaffSession(config, userId) {
  const accessToken = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString()
  await tableRequest(config, '/rest/v1/rpc/create_staff_login_session', {
    method: 'POST',
    body: JSON.stringify({
      p_token_hash: hashSessionToken(accessToken),
      p_user_id: userId,
      p_expires_at: expiresAt,
    }),
  })
  return {
    access_token: accessToken,
    expires_at: expiresAt,
    expires_in: SESSION_TTL_SECONDS,
    token_type: 'bearer',
  }
}

export async function staffSessionUserId(config, token) {
  if (!isCustomStaffSessionToken(token)) return null
  const query = new URLSearchParams({
    select: 'user_id',
    token_hash: `eq.${hashSessionToken(token)}`,
    expires_at: `gt.${new Date().toISOString()}`,
    limit: '1',
  })
  const [session] = await tableRequest(config, `/rest/v1/staff_login_sessions?${query}`)
  return session?.user_id || null
}

export async function revokeStaffSession(config, token) {
  if (!isCustomStaffSessionToken(token)) return
  await tableRequest(config, `/rest/v1/staff_login_sessions?token_hash=eq.${hashSessionToken(token)}`, {
    method: 'DELETE',
  })
}

export async function revokeStaffSessions(config, userId) {
  await tableRequest(config, `/rest/v1/staff_login_sessions?user_id=eq.${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  })
}
