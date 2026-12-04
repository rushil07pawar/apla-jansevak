import { Router } from 'express'
import multer from 'multer'
import {
  getComplaintConfiguration,
  listCitizenComplaints,
  markNotificationRead,
  submitComplaint,
} from '../lib/complaintManagement.js'

const router = Router()
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 5, fileSize: 5 * 1024 * 1024 },
})

function handle(handler) {
  return async (req, res) => {
    try {
      res.json(await handler(req, res))
    } catch (error) {
      const status = error.code?.startsWith('LIMIT_') ? 400
        : Number.isInteger(error.status) ? error.status : 500
      if (status >= 500) console.error('Complaint request failed:', error.message)
      res.status(status).json({ message: status >= 500 ? 'Unable to complete the complaint request.' : error.message })
    }
  }
}

router.get('/configuration', handle(async () => getComplaintConfiguration()))
router.get('/', handle(async req => listCitizenComplaints(req)))
router.post('/', upload.array('photos', 5), handle(async req => submitComplaint(req, req.files)))
router.patch('/notifications/:notificationId/read', handle(async req => markNotificationRead(req, req.params.notificationId)))

export default router
