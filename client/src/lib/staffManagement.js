import { requireSupabase } from './supabaseClient'
import { requireApiUrl } from './apiConfig'
import { getStaffSession } from './staffSession'

function reportRequestFailure(path, options, error, status) {
  if (!import.meta.env.DEV) return
  const message = String(error?.message || error || '')
    .replace(/(authorization\s*[:=]\s*bearer)\s+[^\s,;]+/gi, '$1 [redacted]')
    .replace(/((?:password|access_token|refresh_token|service_role|apikey)\s*[:=]\s*)[^\s,;]+/gi, '$1[redacted]')
  const endpoint = path.split('?')[0].replace(/\/[0-9a-f-]{16,}/gi, '/[id]')
  console.error('Administrator API request failed.', {
    route: window.location.pathname,
    method: options.method || 'GET',
    endpoint,
    status,
    errorName: error?.name || 'Error',
    message,
  })
}

async function request(path, options = {}) {
  let accessToken = getStaffSession()?.access_token
  if (!accessToken) {
    let sessionResult
    try {
      sessionResult = await requireSupabase().auth.getSession()
    } catch (error) {
      reportRequestFailure(path, options, error)
      throw error
    }
    const { data: { session }, error: sessionError } = sessionResult
    if (sessionError) {
      reportRequestFailure(path, options, sessionError)
      throw sessionError
    }
    accessToken = session?.access_token
  }
  if (!accessToken) {
    const error = new Error('Sign in with an authorized municipal staff account.')
    reportRequestFailure(path, options, error, 401)
    throw error
  }

  let response
  try {
    response = await fetch(`${requireApiUrl()}${path}`, {
      ...options,
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(options.body ? { 'content-type': 'application/json' } : {}),
        ...options.headers,
      },
    })
  } catch (error) {
    reportRequestFailure(path, options, error)
    throw error
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const details = [data.message, data.msg, data.details, data.hint, data.code, data.cleanupWarning, data.rollbackWarning]
      .filter(Boolean)
      .join(' — ')
    const requestError = new Error(details || `Request failed (${response.status}).`)
    requestError.status = response.status
    requestError.code = data.code
    reportRequestFailure(path, options, requestError, response.status)
    throw requestError
  }
  return data
}

export async function getStaffDashboard() {
  return request('/api/staff/dashboard')
}

export async function getAdminDashboard() {
  return request('/api/admin/dashboard')
}

export async function takeComplaintAction(complaintId, action) {
  return request(`/api/staff/complaints/${encodeURIComponent(complaintId)}/actions`, {
    method: 'POST',
    body: JSON.stringify(action),
  })
}

export async function getStaffComplaintPhotoUrl(complaintId) {
  const data = await request(`/api/staff/complaints/${encodeURIComponent(complaintId)}/photo`)
  return data.signed_url
}

export async function getAdminDepartments() {
  return request('/api/admin/departments')
}

export async function getAdminComplaintCatalog() {
  return request('/api/admin/complaint-catalog')
}

export async function createComplaintCatalogRecord(record) {
  return request('/api/admin/complaint-catalog', {
    method: 'POST',
    body: JSON.stringify(record),
  })
}

export async function updateComplaintCatalogRecord(entity, id, record) {
  return request(`/api/admin/complaint-catalog/${encodeURIComponent(entity)}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(record),
  })
}

export async function createAdminDepartment(department) {
  return request('/api/admin/departments', {
    method: 'POST',
    body: JSON.stringify(department),
  })
}

export async function updateAdminDepartment(departmentId, department) {
  return request(`/api/admin/departments/${encodeURIComponent(departmentId)}`, {
    method: 'PATCH',
    body: JSON.stringify(department),
  })
}

export async function getAdminWards() {
  return request('/api/admin/wards')
}

export async function getAdminDesignations() {
  return request('/api/admin/designations')
}

export async function getAdminDesignationsForDepartment(departmentId) {
  return request(`/api/admin/designations/department/${encodeURIComponent(departmentId)}`)
}

export async function createStaffDesignation(designation) {
  return request('/api/admin/designations', {
    method: 'POST',
    body: JSON.stringify(designation),
  })
}

export async function updateStaffDesignation(designationId, designation) {
  return request(`/api/admin/designations/${encodeURIComponent(designationId)}`, {
    method: 'PATCH',
    body: JSON.stringify(designation),
  })
}

export async function setStaffDesignationActive(designationId, active) {
  return request(`/api/admin/designations/${encodeURIComponent(designationId)}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: active }),
  })
}

export async function getEligibleReportingOfficers(departmentId, hierarchyLevel, staffUserId = '') {
  const query = new URLSearchParams({ hierarchy_level: String(hierarchyLevel) })
  if (staffUserId) query.set('staff_user_id', staffUserId)
  return request(`/api/admin/reporting-officers/${encodeURIComponent(departmentId)}?${query}`)
}

export async function getAdminStaff() {
  return request('/api/admin/staff')
}

export async function getAdminAuditLogs() {
  return request('/api/admin/audit-logs')
}

export async function getAdminSystemSettings() {
  return request('/api/admin/system-settings')
}

export async function saveAdminSystemSetting(key, setting) {
  return request(`/api/admin/system-settings/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: JSON.stringify(setting),
  })
}

export async function deleteAdminSystemSetting(key) {
  return request(`/api/admin/system-settings/${encodeURIComponent(key)}`, {
    method: 'DELETE',
  })
}

export async function createStaffAccount(profile) {
  return request('/api/admin/staff', {
    method: 'POST',
    body: JSON.stringify(profile),
  })
}

export async function updateStaffAccount(userId, profile) {
  return request(`/api/admin/staff/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(profile),
  })
}

export async function setStaffAccountActive(userId, active) {
  return request(`/api/admin/staff/${encodeURIComponent(userId)}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ active }),
  })
}

export async function setAdminStaffPassword(userId, password) {
  return request(`/api/admin/staff/${encodeURIComponent(userId)}/password`, {
    method: 'PUT',
    body: JSON.stringify({ password }),
  })
}
