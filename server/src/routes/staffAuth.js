import { Router } from 'express'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import {
  createStaffSession,
  getStaffPasswordCredential,
  revokeStaffSession,
  verifyPasswordCredential,
} from '../lib/customStaffAuth.js'
import {
  adminSetupKey,
  authorizeStaffLogin,
  fixedWindowRateLimit,
  normalizeIndianMobile,
  staffAuthConfig,
  staffAuthEnvironmentStatus,
  staffUserIdForMobile,
} from '../lib/staffAuth.js'

const router = Router()
const genericFailure = { message: 'Unable to sign in with those credentials.' }
const invalidMobile = { message: 'Enter a valid Indian mobile number using exactly 10 digits.' }
const ip = req => req.ip || 'unknown'
const adminSupabasePaths = {
  setupState: '/rest/v1/main_admin_setup_state',
  authUser: '/auth/v1/user',
  adminProfile: '/rest/v1/staff_profiles',
  claimSetup: '/rest/v1/rpc/claim_main_system_administrator_setup',
  promoteCitizen: '/rest/v1/rpc/promote_citizen_to_main_system_administrator',
  releaseClaim: '/rest/v1/rpc/release_main_system_administrator_setup',
}

function safeDiagnosticMessage(value) {
  if (typeof value !== 'string') return null
  return value
    .replace(/\b[\w.+-]+@[\w.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
    .replace(/\+?91[\s().-]*[6-9](?:[\s().-]*\d){9}\b/g, '[redacted-mobile]')
    .replace(/\b[6-9]\d{9}\b/g, '[redacted-mobile]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\beyJ[A-Za-z0-9._-]+/g, '[redacted-token]')
    .replace(/\b(password|secret|setup[_ -]?key|api[_ -]?key|token)\b\s*[:=]\s*["']?[^,\s"']+/gi, '$1=[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 240)
}

function adminFailureType(error, status) {
  if (Number.isInteger(status)) return 'http'
  const causeCode = error?.cause?.code || error?.code
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError' ||
      ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(causeCode)) return 'timeout'
  if (['ENOTFOUND', 'EAI_AGAIN', 'ENODATA'].includes(causeCode)) return 'dns'
  if (/certificate|tls|ssl/i.test(`${error?.message || ''} ${error?.cause?.message || ''}`)) return 'tls'
  if (error instanceof TypeError || causeCode) return 'network'
  return 'request'
}

function logAdminSupabaseFailure(label, stage, config, path, error, details = {}) {
  const status = Number.isInteger(details.status) ? details.status : null
  const causeCode = error?.cause?.code || error?.code || null
  const supabaseErrorCode = typeof details.code === 'string' &&
    /^[A-Z0-9_.-]{1,100}$/i.test(details.code)
    ? details.code
    : null
  console.error(label, {
    stage,
    failureType: adminFailureType(error, status),
    exceptionName: error?.name || 'Error',
    exceptionMessage: safeDiagnosticMessage(error?.message),
    causeCode: typeof causeCode === 'string' && /^[A-Z0-9_]+$/i.test(causeCode) ? causeCode : null,
    requestInitiated: true,
    httpResponseReceived: status !== null,
    status,
    supabaseErrorCode,
    supabaseErrorMessage: safeDiagnosticMessage(details.message),
    host: new URL(config.url).hostname,
    path,
  })
}
const staffLoginLimit = fixedWindowRateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  key: req => `staff-login:${ip(req)}:${normalizeIndianMobile(req.body?.mobile) || 'invalid'}`,
})
const adminLoginLimit = fixedWindowRateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  key: req => `admin-login:${ip(req)}`,
})
const adminPromotionLimit = fixedWindowRateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  key: req => `admin-promotion:${ip(req)}`,
})

async function mainAdministratorSetupState(config) {
  const query = new URLSearchParams({
    select: 'setup_completed,setup_claim_id',
    singleton: 'eq.true',
    limit: '1',
  })
  let response
  try {
    response = await fetch(`${config.url}/rest/v1/main_admin_setup_state?${query}`, {
      headers: {
        apikey: config.secretKey,
        authorization: `Bearer ${config.secretKey}`,
      },
      signal: AbortSignal.timeout(5000),
    })
  } catch (cause) {
    const error = new Error('Supabase could not be reached.', { cause })
    error.code = 'SUPABASE_UNAVAILABLE'
    logAdminSupabaseFailure(
      'Admin promotion setup-status query failed:',
      'checking_setup_state',
      config,
      adminSupabasePaths.setupState,
      error,
    )
    throw error
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}))
    const code = typeof payload.code === 'string' ? payload.code : ''
    const error = new Error('Supabase setup-status query failed.')
    error.code = response.status === 401 || response.status === 403
      ? 'SUPABASE_AUTH_FAILED'
      : response.status === 404 || ['42P01', 'PGRST205'].includes(code)
        ? 'DATABASE_MIGRATION_REQUIRED'
        : 'SUPABASE_QUERY_FAILED'
    error.status = response.status
    logAdminSupabaseFailure(
      'Admin promotion setup-status query failed:',
      'checking_setup_state',
      config,
      adminSupabasePaths.setupState,
      error,
      { status: response.status, code, message: payload.message },
    )
    throw error
  }
  const rows = await response.json()
  if (!Array.isArray(rows) || rows.length !== 1 ||
      typeof rows[0].setup_completed !== 'boolean') {
    const error = new Error('Supabase returned an invalid setup-status response.')
    error.code = 'DATABASE_MIGRATION_REQUIRED'
    throw error
  }
  return {
    completed: rows[0].setup_completed,
    inProgress: typeof rows[0].setup_claim_id === 'string',
  }
}

function setupKeyIsConfigured() {
  const key = adminSetupKey()
  return typeof key === 'string' && Buffer.byteLength(key, 'utf8') >= 32
}

function setupKeyMatches(candidate) {
  const expected = adminSetupKey()
  if (!setupKeyIsConfigured() || typeof candidate !== 'string') return false
  const expectedBytes = Buffer.from(expected, 'utf8')
  const candidateBytes = Buffer.from(candidate, 'utf8')
  return expectedBytes.length === candidateBytes.length &&
    timingSafeEqual(expectedBytes, candidateBytes)
}

async function authenticatedUser(config, req) {
  const token = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!token) return null

  let response
  try {
    response = await fetch(`${config.url}/auth/v1/user`, {
      headers: {
        apikey: config.publishableKey,
        authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(8000),
    })
  } catch (cause) {
    const error = new Error('Supabase authentication could not be verified.', { cause })
    error.status = 503
    logAdminSupabaseFailure(
      'Administrator identity verification failed:',
      'verifying_auth_user',
      config,
      adminSupabasePaths.authUser,
      error,
    )
    throw error
  }
  if (!response.ok) {
    if (response.status === 403 || response.status === 429 || response.status >= 500) {
      const payload = await response.json().catch(() => ({}))
      const error = new Error(response.status === 403
        ? 'Supabase rejected the configured authentication key.'
        : 'Supabase authentication could not be verified.')
      error.status = response.status === 429 ? 429 : 503
      error.upstreamStatus = response.status
      error.code = response.status === 403
        ? 'SUPABASE_AUTH_CONFIGURATION'
        : response.status === 429
          ? 'SUPABASE_AUTH_RATE_LIMITED'
          : 'SUPABASE_AUTH_UPSTREAM_FAILURE'
      logAdminSupabaseFailure(
        'Administrator identity verification failed:',
        'verifying_auth_user',
        config,
        adminSupabasePaths.authUser,
        error,
        {
          status: response.status,
          code: payload.code || payload.error_code,
          message: payload.msg || payload.message || payload.error_description,
        },
      )
      throw error
    }
    return null
  }
  const user = await response.json().catch(() => null)
  return typeof user?.id === 'string' ? user : null
}

async function mainAdministratorProfile(config, userId) {
  const query = new URLSearchParams({
    select: 'user_id,role,is_main_system_admin,department_id,active,approved,force_password_change,full_name_en,designation_en',
    user_id: `eq.${userId}`,
    limit: '1',
  })
  const response = await fetch(`${config.url}/rest/v1/staff_profiles?${query}`, {
    headers: {
      apikey: config.secretKey,
      authorization: `Bearer ${config.secretKey}`,
    },
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) {
    const error = new Error('Unable to verify Main System Administrator access.')
    error.status = 503
    error.upstreamStatus = response.status
    throw error
  }
  const profiles = await response.json()
  return Array.isArray(profiles) ? profiles[0] || null : null
}

async function releaseAdministratorSetupClaim(config, claimId) {
  try {
    const response = await fetch(`${config.url}/rest/v1/rpc/release_main_system_administrator_setup`, {
      method: 'POST',
      headers: {
        apikey: config.secretKey,
        authorization: `Bearer ${config.secretKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ p_claim_id: claimId }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      console.error('Administrator promotion claim release failed:', {
        stage: 'releasing_setup_claim',
        status: response.status,
      })
      return false
    }
    return true
  } catch {
    console.error('Administrator promotion claim release failed:', {
      stage: 'releasing_setup_claim',
      status: null,
    })
    return false
  }
}

router.get('/admin-setup/status', async (_req, res) => {
  const envStatus = staffAuthEnvironmentStatus()
  const config = staffAuthConfig()
  if (!config) {
    console.error('Admin promotion status configuration check failed:', {
      stage: 'configuration',
      supabaseUrlPresent: envStatus.supabaseUrlPresent,
      supabaseUrlValid: envStatus.supabaseUrlValid,
      publishableKeyPresent: envStatus.publishableKeyPresent,
      secretKeyPresent: envStatus.secretKeyPresent,
    })
    return res.status(503).json({
      available: false,
      reason: 'BACKEND_CONFIGURATION_MISSING',
      message: 'Backend Supabase configuration is incomplete or invalid.',
    })
  }
  try {
    const setup = await mainAdministratorSetupState(config)
    if (setup.completed) return res.json({ available: false, reason: 'closed' })
    if (setup.inProgress) return res.json({ available: false, reason: 'in_progress' })
    if (!setupKeyIsConfigured()) {
      return res.status(503).json({
        available: false,
        reason: 'ADMIN_SETUP_KEY_MISSING',
        message: 'Initial administrator promotion is disabled by the backend.',
      })
    }
    return res.json({ available: true })
  } catch (error) {
    console.error('Admin promotion status query failed:', {
      reason: error.code || 'SUPABASE_QUERY_FAILED',
      status: error.status || null,
    })
    return res.status(503).json({
      available: false,
      reason: error.code || 'SUPABASE_QUERY_FAILED',
      message: 'Backend could not verify administrator setup. Check migrations and backend logs.',
    })
  }
})

router.post('/admin-promote', adminPromotionLimit, async (req, res) => {
  const config = staffAuthConfig()
  if (!config || !setupKeyIsConfigured()) {
    return res.status(503).json({ message: 'Initial administrator promotion is not available.' })
  }
  if (!setupKeyMatches(req.body?.setupKey)) {
    return res.status(403).json({ message: 'The setup key is invalid or initial setup is closed.' })
  }

  let stage = 'verifying_auth_user'
  try {
    const user = await authenticatedUser(config, req)
    if (!user || !user.email || !user.email_confirmed_at) {
      return res.status(401).json({ message: 'Sign in with the confirmed citizen email account you intend to promote.' })
    }

    stage = 'checking_setup_state'
    const setup = await mainAdministratorSetupState(config)
    if (setup.completed || setup.inProgress) {
      return res.status(409).json({ message: 'Initial administrator promotion is closed or already in progress.' })
    }

    const claimId = randomUUID()
    stage = 'claiming_setup'
    const claimResponse = await fetch(`${config.url}/rest/v1/rpc/claim_main_system_administrator_setup`, {
      method: 'POST',
      headers: {
        apikey: config.secretKey,
        authorization: `Bearer ${config.secretKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ p_claim_id: claimId }),
      signal: AbortSignal.timeout(10000),
    })
    if (!claimResponse.ok) {
      const payload = await claimResponse.json().catch(() => ({}))
      const claimError = new Error('Administrator setup claim was rejected.')
      logAdminSupabaseFailure(
        'Main System Administrator setup claim failed:',
        stage,
        config,
        adminSupabasePaths.claimSetup,
        claimError,
        {
          status: claimResponse.status,
          code: payload.code,
          message: payload.message || payload.msg,
        },
      )
      return res.status(claimResponse.status === 409 ? 409 : 503).json({
        message: 'Initial administrator promotion is closed or another request is in progress.',
      })
    }

    stage = 'promoting_citizen_profile'
    let response
    try {
      response = await fetch(`${config.url}/rest/v1/rpc/promote_citizen_to_main_system_administrator`, {
        method: 'POST',
        headers: {
          apikey: config.secretKey,
          authorization: `Bearer ${config.secretKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ p_user_id: user.id, p_claim_id: claimId }),
        signal: AbortSignal.timeout(10000),
      })
    } catch (cause) {
      const error = new Error('Administrator promotion outcome is unconfirmed.', { cause })
      logAdminSupabaseFailure(
        'Main System Administrator promotion outcome is unconfirmed:',
        stage,
        config,
        adminSupabasePaths.promoteCitizen,
        error,
      )
      return res.status(503).json({
        message: 'Promotion outcome could not be confirmed. The existing account was not changed or deleted; ask the operator to verify setup before retrying.',
      })
    }
    if (!response.ok) {
      const errorPayload = await response.json().catch(() => ({}))
      const errorCode = typeof errorPayload.code === 'string' ? errorPayload.code : ''
      if (response.status < 500) await releaseAdministratorSetupClaim(config, claimId)
      const conflict = response.status === 409 || ['23505', '23514'].includes(errorCode)
      const ineligible = errorCode === '22023'
      const promotionError = new Error('Administrator promotion was rejected.')
      logAdminSupabaseFailure(
        'Main System Administrator promotion was rejected:',
        stage,
        config,
        adminSupabasePaths.promoteCitizen,
        promotionError,
        {
          status: response.status,
          code: errorCode,
          message: errorPayload.message || errorPayload.msg,
        },
      )
      return res.status(conflict ? 409 : ineligible ? 403 : response.status < 500 ? 400 : 503).json({
        message: conflict
          ? 'Another Main System Administrator already exists or this account is not eligible for promotion.'
          : ineligible
            ? 'Only an existing, confirmed Citizen account can be promoted.'
          : 'The existing account could not be promoted. Verify the migration and citizen profile before retrying.',
      })
    }
    const profile = await response.json().catch(() => null)
    if (profile?.user_id !== user.id ||
        profile.role !== 'administrator' ||
        profile.is_main_system_admin !== true ||
        profile.department_id !== null) {
      console.error('Main System Administrator promotion returned an unexpected profile result.')
      return res.status(503).json({
        message: 'Promotion outcome could not be confirmed. The existing account was preserved; ask the operator to verify it before retrying.',
      })
    }
    return res.status(200).json({
      message: 'Your existing account is now the Main System Administrator. Sign in at Administrator Login.',
    })
  } catch (error) {
    logAdminSupabaseFailure(
      'Main System Administrator promotion failed:',
      stage,
      config,
      stage === 'verifying_auth_user'
        ? adminSupabasePaths.authUser
        : stage === 'checking_setup_state'
          ? adminSupabasePaths.setupState
          : stage === 'claiming_setup'
            ? adminSupabasePaths.claimSetup
            : adminSupabasePaths.promoteCitizen,
      error,
      { status: error.upstreamStatus || null },
    )
    return res.status(error.status === 429 ? 429 : error.status === 503 ? 503 : 500).json({
      message: error.status === 429
        ? 'Supabase is rate limiting account verification. Wait before retrying.'
        : error.status === 503
          ? 'The backend could not verify your account or contact Supabase. Retry after the service is available.'
          : 'Unable to verify the existing account for promotion.',
    })
  }
})

router.post('/admin-login', adminLoginLimit, async (req, res) => {
  const config = staffAuthConfig()
  if (!config) return res.status(503).json({ message: 'Administrator login is not configured.' })
  let stage = 'verifying_auth_user'
  try {
    const user = await authenticatedUser(config, req)
    if (!user) return res.status(401).json(genericFailure)
    stage = 'checking_admin_profile'
    const profile = await mainAdministratorProfile(config, user.id)
    if (!user.email || !user.email_confirmed_at ||
        !profile ||
        profile.role !== 'administrator' ||
        profile.is_main_system_admin !== true ||
        profile.department_id !== null ||
        !profile.active ||
        !profile.approved ||
        profile.force_password_change) {
      return res.status(401).json(genericFailure)
    }
    return res.json({
      staff: {
        user_id: profile.user_id,
        role: profile.role,
        is_main_system_admin: profile.is_main_system_admin,
        department_id: null,
      },
    })
  } catch (error) {
    logAdminSupabaseFailure(
      'Main System Administrator login verification failed:',
      stage,
      config,
      stage === 'verifying_auth_user'
        ? adminSupabasePaths.authUser
        : adminSupabasePaths.adminProfile,
      error,
      { status: error.upstreamStatus || null },
    )
    return res.status(error.status === 429 ? 429 : error.status === 503 ? 503 : 500).json({
      message: error.status === 429
        ? 'Supabase is rate limiting administrator verification. Wait before retrying.'
        : error.status === 503
          ? 'The administrator authorization service is temporarily unavailable.'
          : 'Unable to verify administrator access.',
    })
  }
})

async function loginStaff(req, res) {
  const mobile = normalizeIndianMobile(req.body?.mobile)
  const password = typeof req.body?.password === 'string' ? req.body.password : ''
  const config = staffAuthConfig()
  if (!mobile) return res.status(400).json(invalidMobile)
  if (!password) return res.status(400).json({ message: 'Enter your password.' })
  if (!config) return res.status(503).json({ message: 'Staff login is not configured. Contact the system administrator.' })
  try {
    const userId = await staffUserIdForMobile(config, mobile)
    const credential = userId ? await getStaffPasswordCredential(config, userId) : null
    if (!await verifyPasswordCredential(password, credential)) {
      return res.status(401).json(genericFailure)
    }
    const access = await authorizeStaffLogin(config, userId, mobile)
    if (!access.authorized) {
      return res.status(access.status).json({ message: access.message })
    }
    const session = await createStaffSession(config, userId)
    const { staff } = access
    return res.status(200).json({
      session,
      staff: {
        user_id: staff.user_id,
        role: staff.role,
        department_id: staff.department_id,
        department: staff.department,
        staff_id: staff.staff_id,
        full_name_mr: staff.full_name_mr,
        full_name_en: staff.full_name_en,
        designation_mr: staff.designation_mr,
        designation_en: staff.designation_en,
        is_main_system_admin: staff.isMainAdministrator,
        wards: staff.wards,
        permissions: staff.permissions,
        reports_to: staff.reportsTo,
      },
    })
  } catch (error) {
    if (error.diagnostic) {
      console.error('Staff password authentication failed:', {
        reason: error.code,
        ...error.diagnostic,
      })
    }
    if (error.status === 429) return res.status(429).json({ message: error.message })
    if (error.status === 503) return res.status(503).json({ message: error.message })
    if (error instanceof TypeError) {
      console.error('Staff authorization verification failed:', {
        stage: 'verifying_staff_profile_and_permissions',
        reason: 'STAFF_AUTHORIZATION_NETWORK_FAILURE',
        failureType: 'network',
        exceptionName: error.name,
        status: null,
      })
      return res.status(503).json({ message: 'Could not reach Supabase to verify staff login. Check the server connection and try again.' })
    }
    console.error('Staff login authorization failed:', {
      exceptionName: error.name || 'Error',
      status: Number.isInteger(error.status) ? error.status : null,
    })
    return res.status(500).json({ message: 'Unable to verify staff access right now. Please try again later.' })
  }
}

router.post('/login', staffLoginLimit, loginStaff)
router.post('/logout', async (req, res) => {
  const config = staffAuthConfig()
  const token = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!config) return res.status(503).json({ message: 'Staff login is not configured. Contact the system administrator.' })
  try {
    await revokeStaffSession(config, token)
    return res.status(204).end()
  } catch (error) {
    console.error('Staff logout session revocation failed:', {
      status: Number.isInteger(error.status) ? error.status : null,
      errorName: error.name || 'Error',
    })
    return res.status(503).json({ message: 'Could not revoke the staff session. Try again.' })
  }
})

export default router
