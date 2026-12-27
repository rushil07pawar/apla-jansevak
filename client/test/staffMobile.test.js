import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isValidStaffMobile, staffMobileDigitsFromInput } from '../src/lib/staffMobile.js'

test('staff mobile input keeps a fixed +91 prefix and validates exactly ten digits', () => {
  assert.equal(staffMobileDigitsFromInput('9876543210'), '9876543210')
  assert.equal(staffMobileDigitsFromInput('+919876543210'), '9876543210')
  assert.equal(isValidStaffMobile(staffMobileDigitsFromInput('9876543210')), true)
  assert.equal(isValidStaffMobile(staffMobileDigitsFromInput('+919876543210')), true)
  assert.equal(isValidStaffMobile('987654321'), false)
  assert.equal(isValidStaffMobile('98765432100'), false)
  assert.equal(staffMobileDigitsFromInput('987 6543210', '987'), '987')
  assert.equal(staffMobileDigitsFromInput('987-6543210', '987'), '987')
})
