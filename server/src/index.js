import 'dotenv/config'
import { createApp } from './app.js'
import { processOverdueComplaints } from './lib/complaintManagement.js'

const app = createApp()
const port = Number(process.env.PORT) || 5000
app.listen(port, () => console.log(`AplaJansevak API listening on port ${port}`))

if (process.env.NODE_ENV !== 'test') {
  const runSlaCheck = () => {
    processOverdueComplaints()
      .catch(error => console.error('SLA breach check failed:', error.message))
  }
  runSlaCheck()
  setInterval(runSlaCheck, 5 * 60 * 1000)
}
