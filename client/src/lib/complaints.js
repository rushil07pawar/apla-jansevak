import { requireSupabase } from './supabaseClient'
import { requireApiUrl } from './apiConfig'

async function complaintRequest(path, options = {}) {
  const { data: { session }, error } = await requireSupabase().auth.getSession()
  if (error) throw error
  if (!session?.access_token) throw new Error('Sign in to submit or view complaints.')
  const response = await fetch(`${requireApiUrl()}${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${session.access_token}`,
      ...options.headers,
    },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.message || 'Complaint request failed.')
  return data
}

export async function getComplaintConfiguration() {
  return complaintRequest('/api/complaints/configuration')
}

export async function submitComplaint({ title, categoryId, subcategoryId, description, photos, coordinates, wardId, formattedAddress }) {
  if (!photos?.length || photos.length > 5) throw new Error('Submit between one and five photographs.')
  for (const photo of photos) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) throw new Error('Choose JPEG, PNG, or WebP photographs.')
    if (!photo.size || photo.size > 5 * 1024 * 1024) throw new Error('Each photograph must be smaller than 5 MB.')
  }
  if (!coordinates?.latitude || !coordinates?.longitude) throw new Error('Confirm the complaint location before submission.')
  const form = new FormData()
  form.set('title', title)
  form.set('category_id', categoryId)
  form.set('subcategory_id', subcategoryId)
  form.set('description', description)
  form.set('ward_id', wardId)
  form.set('latitude', String(coordinates.latitude))
  form.set('longitude', String(coordinates.longitude))
  form.set('formatted_address', formattedAddress || '')
  form.set('location_source', coordinates.source)
  form.set('location_accuracy_meters', coordinates.accuracy == null ? '' : String(coordinates.accuracy))
  form.set('location_verified', 'true')
  form.set('priority', String(coordinates.priority || 3))
  photos.forEach(photo => form.append('photos', photo, photo.name))
  return complaintRequest('/api/complaints', { method: 'POST', body: form })
}

export async function getComplaint(id) {
  const data = await complaintRequest('/api/complaints')
  const complaint = data.complaints.find(row => row.id === id || row.reference_number === id)
  if (!complaint) throw new Error('Complaint not found or you are not authorized to view it.')
  return { ...complaint, history: data.history?.[complaint.id] || [], attachments: data.attachments?.[complaint.id] || [], notifications: data.notifications || [] }
}

export async function listCitizenComplaints() {
  return complaintRequest('/api/complaints')
}

export async function markComplaintNotificationRead(notificationId) {
  return complaintRequest(`/api/complaints/notifications/${encodeURIComponent(notificationId)}/read`, { method: 'PATCH' })
}
