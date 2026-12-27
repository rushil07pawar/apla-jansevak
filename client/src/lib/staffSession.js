const SESSION_STORAGE_KEY = 'apla_staff_session'

export function getStaffSession() {
  const serialized = sessionStorage.getItem(SESSION_STORAGE_KEY)
  if (!serialized) return null
  let session
  try {
    session = JSON.parse(serialized)
  } catch {
    clearStaffSession()
    return null
  }
  if (typeof session.access_token !== 'string' ||
      typeof session.expires_at !== 'string' ||
      Date.parse(session.expires_at) <= Date.now()) {
    clearStaffSession()
    return null
  }
  return session
}

export function setStaffSession(session) {
  if (typeof session?.access_token !== 'string' ||
      typeof session?.expires_at !== 'string' ||
      Date.parse(session.expires_at) <= Date.now()) {
    throw new Error('The staff login service returned an invalid session.')
  }
  sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
    access_token: session.access_token,
    expires_at: session.expires_at,
  }))
}

export function clearStaffSession() {
  sessionStorage.removeItem(SESSION_STORAGE_KEY)
}
