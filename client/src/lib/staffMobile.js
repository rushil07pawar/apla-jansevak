export function isValidStaffMobile(value) {
  return /^[6-9][0-9]{9}$/.test(value)
}

export function staffMobileDigitsFromInput(value, currentValue = '') {
  const digits = value.startsWith('+91') ? value.slice(3) : value
  return /^[0-9]{0,10}$/.test(digits) ? digits : currentValue
}
