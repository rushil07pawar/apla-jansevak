import exifr from 'exifr'
import { staffAuthConfig } from './staffAuth.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function apiError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

function configOrThrow() {
  const config = staffAuthConfig()
  if (!config) throw apiError(503, 'Supabase is not configured for complaint operations.')
  return config
}

async function serviceRequest(config, path, options = {}) {
  const response = await fetch(`${config.url}${path}`, {
    ...options,
    headers: {
      apikey: config.secretKey,
      authorization: `Bearer ${config.secretKey}`,
      'content-type': 'application/json',
      ...options.headers,
    },
  })
  const text = await response.text()
  let data
  try { data = text ? JSON.parse(text) : null } catch { data = null }
  if (!response.ok) {
    const error = apiError(response.status === 401 || response.status === 403 ? 403 : 502,
      data?.message || data?.msg || 'Supabase complaint operation failed.')
    error.supabaseCode = data?.code
    throw error
  }
  return data
}

export async function authenticateCitizen(req) {
  const config = configOrThrow()
  const token = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!token) throw apiError(401, 'Sign in to submit or view complaints.')
  const response = await fetch(`${config.url}/auth/v1/user`, {
    headers: { apikey: config.publishableKey, authorization: `Bearer ${token}` },
  })
  if (!response.ok) throw apiError(401, 'Your session is invalid or expired.')
  const user = await response.json()
  const profileRows = await serviceRequest(config, `/rest/v1/profiles?${new URLSearchParams({ select: 'id', id: `eq.${user.id}`, limit: '1' })}`)
  if (!profileRows.length) throw apiError(403, 'A verified citizen profile is required.')
  return { config, token, user }
}

export async function listComplaintConfiguration(config) {
  const categories = await serviceRequest(config,
    '/rest/v1/complaint_categories?select=id,department_id,code,name,name_mr,department:departments(id,name,name_mr)&is_active=eq.true&order=name.asc')
  const categoryIds = categories.map(category => category.id)
  const [subcategories, wards] = await Promise.all([
    categoryIds.length
      ? serviceRequest(config, `/rest/v1/complaint_subcategories?${new URLSearchParams({
        select: 'id,category_id,code,name,name_mr',
        is_active: 'eq.true',
        category_id: `in.(${categoryIds.join(',')})`,
        order: 'name.asc',
      })}`)
      : [],
    serviceRequest(config, '/rest/v1/wards?select=id,ward_number,ward_name,is_active&is_active=eq.true&order=ward_number.asc'),
  ])
  return { categories, subcategories, wards }
}

export async function getComplaintConfiguration() {
  return listComplaintConfiguration(configOrThrow())
}

export async function getAdminComplaintCatalog(config) {
  const [departments, categories, subcategories] = await Promise.all([
    serviceRequest(config, '/rest/v1/departments?select=id,code,name,name_mr&order=name.asc'),
    serviceRequest(config, '/rest/v1/complaint_categories?select=id,department_id,code,name,name_mr,is_active,department:departments(id,name,name_mr)&order=name.asc'),
    serviceRequest(config, '/rest/v1/complaint_subcategories?select=id,category_id,code,name,name_mr,is_active&order=name.asc'),
  ])
  return { departments, categories, subcategories }
}

export async function manageComplaintCatalog(config, actorId, input) {
  const entity = input?.entity
  const action = input?.action
  if (!['category', 'subcategory'].includes(entity) ||
      !['create', 'update', 'set_active'].includes(action) ||
      (action !== 'create' && !UUID_PATTERN.test(input?.id || '')) ||
      (action === 'set_active' && typeof input?.is_active !== 'boolean') ||
      (action !== 'set_active' &&
        (typeof input?.name !== 'string' || input.name.trim().length < 2 ||
          input.name.trim().length > (entity === 'category' ? 120 : 160) ||
          (input.name_mr != null &&
            (typeof input.name_mr !== 'string' || input.name_mr.trim().length > 180)))) ||
      (entity === 'category' && action !== 'set_active' && !UUID_PATTERN.test(input?.department_id || '')) ||
      (entity === 'subcategory' && action !== 'set_active' && !UUID_PATTERN.test(input?.category_id || ''))) {
    throw apiError(400, 'Provide a valid category or subcategory operation and its required fields.')
  }

  try {
    const result = await serviceRequest(config, '/rest/v1/rpc/manage_complaint_catalog', {
      method: 'POST',
      body: JSON.stringify({
        p_actor: actorId,
        p_entity: entity,
        p_action: action,
        p_id: input.id || null,
        p_department_id: input.department_id || null,
        p_category_id: input.category_id || null,
        p_name: input.name?.trim() || null,
        p_name_mr: input.name_mr?.trim() || null,
        p_is_active: input.is_active ?? null,
      }),
    })
    return Array.isArray(result) ? result[0] : result
  } catch (error) {
    if (error.supabaseCode === '23505') {
      throw apiError(409, 'A category or subcategory with that name already exists.')
    }
    if (error.supabaseCode === '23503') {
      throw apiError(400, 'Select an existing department or parent category.')
    }
    throw error
  }
}

export async function extractExifLocation(files) {
  for (const file of files) {
    try {
      const metadata = await exifr.parse(file.buffer, { gps: true })
      if (metadata?.latitude != null && metadata?.longitude != null &&
          Number.isFinite(metadata.latitude) && Number.isFinite(metadata.longitude) &&
          Math.abs(metadata.latitude) <= 90 && Math.abs(metadata.longitude) <= 180) {
        return { latitude: metadata.latitude, longitude: metadata.longitude, status: 'found' }
      }
      if (metadata) return { latitude: null, longitude: null, status: 'missing' }
    } catch {
      return { latitude: null, longitude: null, status: 'invalid' }
    }
  }
  return { latitude: null, longitude: null, status: 'not_processed' }
}

function parseCoordinates(body) {
  const latitude = Number(body.latitude)
  const longitude = Number(body.longitude)
  const accuracy = body.location_accuracy_meters === '' || body.location_accuracy_meters == null
    ? null
    : Number(body.location_accuracy_meters)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw apiError(400, 'A valid confirmed latitude and longitude are required.')
  }
  if (accuracy != null && (!Number.isFinite(accuracy) || accuracy < 0)) {
    throw apiError(400, 'Location accuracy is invalid.')
  }
  return { latitude, longitude, accuracy }
}

export async function submitComplaint(req, files) {
  const { config, token, user } = await authenticateCitizen(req)
  if (!Array.isArray(files) || !files.length || files.length > 5) {
    throw apiError(400, 'Submit between one and five photographs.')
  }

  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
  for (const file of files) {
    if (!allowedTypes.has(file.mimetype)) throw apiError(400, 'Only JPEG, PNG, and WebP photographs are accepted.')
    if (!file.size || file.size > 5 * 1024 * 1024) throw apiError(400, 'Each photograph must be between 1 byte and 5 MB.')
  }

  const categoryId = req.body.category_id
  const subcategoryId = req.body.subcategory_id
  if (!UUID_PATTERN.test(categoryId) || !UUID_PATTERN.test(subcategoryId) || !UUID_PATTERN.test(req.body.ward_id)) {
    throw apiError(400, 'Valid category, subcategory, and ward are required.')
  }
  const [category] = await serviceRequest(config, `/rest/v1/complaint_categories?${new URLSearchParams({
    select: 'id,department_id',
    id: `eq.${categoryId}`,
    is_active: 'eq.true',
    limit: '1',
  })}`)
  const [subcategory] = await serviceRequest(config, `/rest/v1/complaint_subcategories?${new URLSearchParams({
    select: 'id,category_id',
    id: `eq.${subcategoryId}`,
    is_active: 'eq.true',
    limit: '1',
  })}`)
  if (!category || !subcategory || subcategory.category_id !== category.id || !category.department_id) {
    throw apiError(400, 'Select an active subcategory belonging to the selected category.')
  }
  const title = String(req.body.title || '').trim()
  const description = String(req.body.description || '').trim()
  if (title.length < 5 || title.length > 160) throw apiError(400, 'Title must be between 5 and 160 characters.')
  if (description.length < 10 || description.length > 5000) throw apiError(400, 'Description must be between 10 and 5000 characters.')
  if (String(req.body.location_verified) !== 'true') throw apiError(400, 'Confirm the complaint location before submission.')

  const locationSource = String(req.body.location_source || '')
  if (!['image_exif', 'device_gps', 'manual_pin'].includes(locationSource)) {
    throw apiError(400, 'A valid location source is required.')
  }
  const { latitude, longitude, accuracy } = parseCoordinates(req.body)
  const exif = await extractExifLocation(files)

  const rpcBody = {
    p_citizen_id: user.id,
    p_category_id: categoryId,
    p_subcategory_id: subcategoryId,
    p_title: title,
    p_description: description,
    p_ward_id: req.body.ward_id,
    p_latitude: latitude,
    p_longitude: longitude,
    p_formatted_address: String(req.body.formatted_address || '').trim() || null,
    p_location_source: locationSource,
    p_location_accuracy_meters: accuracy,
    p_location_verified: true,
    p_image_gps_status: exif.status,
    p_priority: Number(req.body.priority || 3),
  }
  const rpcResponse = await fetch(`${config.url}/rest/v1/rpc/submit_citizen_complaint`, {
    method: 'POST',
    headers: {
      apikey: config.publishableKey,
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      prefer: 'return=representation',
    },
    body: JSON.stringify(rpcBody),
  })
  const rpcText = await rpcResponse.text()
  let complaint
  try { complaint = rpcText ? JSON.parse(rpcText) : null } catch { complaint = null }
  if (!rpcResponse.ok) throw apiError(rpcResponse.status === 400 ? 400 : 502,
    Array.isArray(complaint) ? complaint[0]?.message : complaint?.message || 'Unable to submit the complaint.')
  if (Array.isArray(complaint)) complaint = complaint[0]

  const uploaded = []
  try {
    for (const file of files) {
      const extension = file.mimetype === 'image/jpeg' ? 'jpg' : file.mimetype === 'image/png' ? 'png' : 'webp'
      const attachmentId = crypto.randomUUID()
      const path = `${user.id}/${complaint.id}/${attachmentId}.${extension}`
      const uploadResponse = await fetch(`${config.url}/storage/v1/object/complaint-photos/${path}`, {
        method: 'POST',
        headers: {
          apikey: config.secretKey,
          authorization: `Bearer ${config.secretKey}`,
          'content-type': file.mimetype,
          'x-upsert': 'false',
        },
        body: file.buffer,
      })
      if (!uploadResponse.ok) throw apiError(502, 'A photograph could not be stored.')
      await serviceRequest(config, '/rest/v1/complaint_attachments', {
        method: 'POST',
        headers: { prefer: 'return=representation' },
        body: JSON.stringify({
          id: attachmentId,
          complaint_id: complaint.id,
          storage_path: path,
          attachment_type: 'complaint',
          content_type: file.mimetype,
          byte_size: file.size,
          exif_latitude: exif.latitude,
          exif_longitude: exif.longitude,
          exif_status: exif.status,
          uploaded_by: user.id,
        }),
      })
      uploaded.push(path)
    }
  } catch (error) {
    if (uploaded.length) {
      await fetch(`${config.url}/storage/v1/object/complaint-photos`, {
        method: 'DELETE',
        headers: { apikey: config.secretKey, authorization: `Bearer ${config.secretKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ prefixes: uploaded }),
      }).catch(() => null)
    }
    throw error
  }

  return complaint
}

export async function listCitizenComplaints(req) {
  const { config, user } = await authenticateCitizen(req)
  const query = new URLSearchParams({
    select: 'id,reference_number,title,category,subcategory,description,status,routing_status,ward_id,department_id,latitude,longitude,formatted_address,location_source,location_accuracy_meters,location_verified,submitted_at,sla_due_at,sla_status,breached_at,resolved_at,closed_at,created_at,updated_at',
    citizen_id: `eq.${user.id}`,
    order: 'created_at.desc',
  })
  let complaints
  try {
    complaints = await serviceRequest(config, `/rest/v1/complaints?${query}`)
  } catch (error) {
    if (!/column\s+complaints\.[a-z_]+\s+does not exist/i.test(error.message)) throw error
    const legacyQuery = new URLSearchParams({
      select: 'id,category,description,status,ward_id,department_id,latitude,longitude,photo_path,created_at,updated_at',
      citizen_id: `eq.${user.id}`,
      order: 'created_at.desc',
    })
    complaints = await serviceRequest(config, `/rest/v1/complaints?${legacyQuery}`)
  }
  const ids = complaints.map(row => row.id)
  if (!ids.length) return { complaints: [], history: {}, attachments: {}, notifications: [] }
  const inFilter = `in.(${ids.join(',')})`
  const [history, attachments, notifications] = await Promise.all([
    serviceRequest(config, `/rest/v1/complaint_status_history?${new URLSearchParams({ select: '*', complaint_id: inFilter, order: 'created_at.asc' })}`),
    serviceRequest(config, `/rest/v1/complaint_attachments?${new URLSearchParams({ select: 'id,complaint_id,storage_path,attachment_type,content_type,created_at', complaint_id: inFilter, order: 'created_at.asc' })}`),
    serviceRequest(config, `/rest/v1/complaint_notifications?${new URLSearchParams({ select: 'id,complaint_id,type,title,message,read_at,created_at', recipient_user_id: `eq.${user.id}`, order: 'created_at.desc', limit: '50' })}`),
  ])
  return {
    complaints,
    history: Object.fromEntries(ids.map(id => [id, history.filter(row => row.complaint_id === id)])),
    attachments: Object.fromEntries(ids.map(id => [id, attachments.filter(row => row.complaint_id === id)])),
    notifications,
  }
}

export async function processOverdueComplaints() {
  const config = configOrThrow()
  return serviceRequest(config, '/rest/v1/rpc/process_overdue_complaints', {
    method: 'POST',
    body: '{}',
  })
}

export async function markNotificationRead(req, notificationId) {
  const { config, user } = await authenticateCitizen(req)
  if (!UUID_PATTERN.test(notificationId)) throw apiError(400, 'Invalid notification ID.')
  const rows = await serviceRequest(config, `/rest/v1/complaint_notifications?${new URLSearchParams({ select: 'id', id: `eq.${notificationId}`, recipient_user_id: `eq.${user.id}`, limit: '1' })}`)
  if (!rows.length) throw apiError(404, 'Notification not found.')
  return serviceRequest(config, `/rest/v1/complaint_notifications?${new URLSearchParams({ id: `eq.${notificationId}`, recipient_user_id: `eq.${user.id}` })}`, {
    method: 'PATCH',
    headers: { prefer: 'return=representation' },
    body: JSON.stringify({ read_at: new Date().toISOString() }),
  })
}
