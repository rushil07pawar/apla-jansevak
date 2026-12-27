import { Component, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, CheckCircle2, Construction, Droplets, Eye, EyeOff, ImagePlus, Lightbulb, LogIn, MapPin, RefreshCw, Search, ShieldCheck, Trash2, Trees } from 'lucide-react'
import { CircleMarker, MapContainer, TileLayer, useMapEvents } from 'react-leaflet'
import exifr from 'exifr'
import 'leaflet/dist/leaflet.css'
import { getCitizenIdentity, getMainAdministratorSetupStatus, registerCitizen, setupMainAdministrator, signInCitizen, signInMainAdministrator, signInStaff, signOutStaff } from './lib/auth'
import { getComplaint, getComplaintConfiguration, submitComplaint } from './lib/complaints'
import { createAdminDepartment, createComplaintCatalogRecord, createStaffAccount, createStaffDesignation, deleteAdminSystemSetting, getAdminAuditLogs, getAdminComplaintCatalog, getAdminDashboard, getAdminDepartments, getAdminDesignations, getAdminDesignationsForDepartment, getAdminStaff, getAdminSystemSettings, getAdminWards, getEligibleReportingOfficers, getStaffComplaintPhotoUrl, getStaffDashboard, saveAdminSystemSetting, setAdminStaffPassword, setStaffAccountActive, setStaffDesignationActive, takeComplaintAction, updateAdminDepartment, updateComplaintCatalogRecord, updateStaffAccount, updateStaffDesignation } from './lib/staffManagement'
import { isSupabaseConfigured, requireSupabase } from './lib/supabaseClient'
import { isValidStaffMobile, staffMobileDigitsFromInput } from './lib/staffMobile'
import './App.css'

const complaintCategories = []

const COPYRIGHT_YEAR = 2026
const AdminShellContext = createContext(false)
const registrationFields = [
  { name: 'fullName', label: 'Full name', type: 'text', autoComplete: 'name' },
  { name: 'username', label: 'Username', type: 'text', autoComplete: 'username' },
  { name: 'phone', label: 'Mobile number (E.164, e.g. +919876543210)', type: 'tel', autoComplete: 'tel' },
  { name: 'address', label: 'Residential address', type: 'text', autoComplete: 'street-address' },
  { name: 'email', label: 'Email address', type: 'email', autoComplete: 'email' },
  { name: 'password', label: 'Password', type: 'password', autoComplete: 'new-password' },
  { name: 'confirm', label: 'Confirm password', type: 'password', autoComplete: 'new-password' },
]
const civicServices = [
  { title: 'Construction / Roads', description: 'Potholes, damaged roads and footpath issues.', Icon: Construction },
  { title: 'Water Supply', description: 'Water shortage, leakage and drainage blockages.', Icon: Droplets },
  { title: 'Cleaning / Swachhata', description: 'Waste collection and public sanitation concerns.', Icon: Trash2 },
  { title: 'Electrical', description: 'Streetlights and other civic electrical issues.', Icon: Lightbulb },
  { title: 'Garden / Udyan', description: 'Park maintenance and damaged trees.', Icon: Trees },
]

function Brand() {
  return (
    <Link className="brand" to="/" aria-label="AplaJansevak home">
      <span className="brand-mark" aria-hidden="true"><MapPin size={21} /></span>
      <span className="brand-copy">AplaJansevak<small>आपला जनसेवक</small></span>
    </Link>
  )
}

function Header() {
  return (
    <header className="site-header">
      <div className="header-inner">
        <Brand />
        <nav aria-label="Main navigation">
          <Link className="nav-login" to="/login">Citizen login</Link>
          <Link className="nav-register" to="/register">Register as a citizen</Link>
        </nav>
      </div>
    </header>
  )
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <Brand />
        <p>BNCMC, Bhiwandi</p>
        <small>© {COPYRIGHT_YEAR} AplaJansevak. Your Voice, Our Responsibility.</small>
      </div>
    </footer>
  )
}

function Layout({ children, home = false, isAdminShell = false }) {
  const insideAdminShell = useContext(AdminShellContext)
  if (insideAdminShell && !isAdminShell) return children

  return (
    <div className={home ? 'app-shell home-shell' : 'app-shell'}>
      <Header />
      <main>{children}</main>
      <Footer />
    </div>
  )
}

function Home() {
  return (
    <Layout home>
      <section className="home-hero">
        <div className="hero-content">
          <p className="eyebrow">BNCMC · Bhiwandi · Ward No. 06 pilot</p>
          <h1>Your Voice, Our Responsibility.</h1>
          <p className="hero-lede">Report civic problems and help make your neighbourhood better.</p>
          <div className="hero-actions">
            <Link className="button button-primary" to="/complaints/new">Report an Issue <ArrowRight size={18} /></Link>
            <Link className="button button-secondary" to="/track"><Search size={18} /> Track a Complaint</Link>
          </div>
          <p className="hero-citizen-link">New to AplaJansevak? <Link to="/register">Create a citizen account</Link></p>
          <p className="hero-note"><ShieldCheck size={17} /> A citizen-first service for Bhiwandi</p>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-orbit orbit-one" />
          <div className="art-orbit orbit-two" />
          <div className="art-pin"><MapPin size={50} strokeWidth={1.5} /></div>
          <span className="art-label">Bhiwandi</span>
          <span className="art-ward">Ward 06</span>
        </div>
      </section>
      <section className="civic-services" aria-labelledby="civic-services-title">
        <div className="section-heading">
          <p className="eyebrow">Civic services</p>
          <h2 id="civic-services-title">What would you like to report?</h2>
          <p>Choose from common neighbourhood concerns to get started.</p>
        </div>
        <div className="service-grid">
          {civicServices.map(({ title, description, Icon }) => (
            <article className="service-card" key={title}>
              <span className="service-icon" aria-hidden="true"><Icon size={22} /></span>
              <h3>{title}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
        <Link className="section-action" to="/complaints/new">Report a civic issue <ArrowRight size={17} /></Link>
      </section>
      <section className="how-it-works" aria-labelledby="how-it-works-title">
        <div className="section-heading">
          <p className="eyebrow">A simple process</p>
          <h2 id="how-it-works-title">How it works</h2>
          <p>Share a local concern and follow its progress from your citizen account.</p>
        </div>
        <ol className="steps-grid">
          <li><span className="step-number">01</span><h3>Sign in or register</h3><p>Use your citizen account to access complaint services.</p></li>
          <li><span className="step-number">02</span><h3>Tell us what happened</h3><p>Choose a category, describe the issue, and add its location and a photo.</p></li>
          <li><span className="step-number">03</span><h3>Follow updates</h3><p>Return to your account to check the complaint status and updates.</p></li>
        </ol>
      </section>
      <section className="staff-access" aria-labelledby="staff-access-title">
        <div>
          <p className="eyebrow">Separate, authorized access</p>
          <h2 id="staff-access-title">Municipal Staff Portal</h2>
          <p>For authorized municipal officers and department staff.</p>
        </div>
        <div className="staff-access-actions">
          <Link className="button button-staff" to="/staff-login">Municipal Staff Login <LogIn size={18} /></Link>
          <Link className="admin-login-link" to="/admin-login">Administrator Login</Link>
        </div>
      </section>
    </Layout>
  )
}

function safeReturnPath(value) {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/complaints/new'
}

function Auth({ register = false }) {
  const [values, setValues] = useState({})
  const [errors, setErrors] = useState({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const returnTo = safeReturnPath(searchParams.get('redirectTo'))

  function validate() {
    const next = {}
    const fields = register
      ? registrationFields
      : [{ name: 'email', label: 'Email address' }, { name: 'password', label: 'Password' }]

    fields.forEach(({ name, label }) => {
      if (!String(values[name] || '').trim()) next[name] = `${label} is required.`
    })

    if (register) {
      if (values.fullName && (values.fullName.trim().length < 2 || values.fullName.length > 100)) {
        next.fullName = 'Enter a name between 2 and 100 characters.'
      }
      if (values.username && !/^[A-Za-z0-9_]{3,30}$/.test(values.username.trim())) {
        next.username = 'Use 3–30 letters, numbers, or underscores.'
      }
      if (values.phone && !/^\+[1-9][0-9]{7,14}$/.test(values.phone.trim())) {
        next.phone = 'Use international format, for example +919876543210.'
      }
      if (values.address && (values.address.trim().length < 10 || values.address.trim().length > 300)) {
        next.address = 'Address must be 10–300 characters.'
      }
      if (values.password && values.password.length < 8) next.password = 'Password must be at least 8 characters.'
      if (values.password !== values.confirm) next.confirm = 'Passwords do not match.'
    }

    return next
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setMessage('')
    const nextErrors = validate()
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    setBusy(true)
    try {
      if (register) {
        const result = await registerCitizen(values)
        if (!result.session) {
          setMessage('Registration received. Confirm your email, then sign in to continue.')
          return
        }
        await getCitizenIdentity(result.user)
      } else {
        await signInCitizen(values)
      }
      navigate(returnTo, { replace: true })
    } catch (error) {
      setMessage(error.message || 'Unable to complete this request.')
    } finally {
      setBusy(false)
    }
  }

  const fields = register
    ? registrationFields
    : [
        { name: 'email', label: 'Email address', type: 'email', autoComplete: 'email' },
        { name: 'password', label: 'Password', type: 'password', autoComplete: 'current-password' },
      ]

  return (
    <Layout>
      <section className="auth-page">
        <div className="auth-intro">
          <p className="eyebrow">Citizen access</p>
          <h1>{register ? 'Register as a citizen' : 'Welcome back'}</h1>
          <p>{register ? 'Create your account to report and follow local civic concerns.' : 'Sign in to continue to your citizen services.'}</p>
          {!isSupabaseConfigured && <p className="notice notice-error">Citizen authentication is not configured in this deployment.</p>}
        </div>
        <form className="form-card" onSubmit={handleSubmit} noValidate>
          {fields.map(({ name, label, type, autoComplete }) => (
            <label className="field" key={name}>
              <span>{label}</span>
              <input
                type={type}
                autoComplete={autoComplete}
                maxLength={name === 'address' ? 300 : name === 'password' || name === 'confirm' ? undefined : 100}
                value={values[name] || ''}
                aria-invalid={Boolean(errors[name])}
                aria-describedby={errors[name] ? `${name}-error` : undefined}
                onChange={event => setValues(current => ({ ...current, [name]: event.target.value }))}
                required
              />
              {errors[name] && <small className="field-error" id={`${name}-error`}>{errors[name]}</small>}
            </label>
          ))}
          <button className="button button-primary form-submit" type="submit" disabled={busy || !isSupabaseConfigured}>
            {busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'} <ArrowRight size={18} />
          </button>
          {message && <p className={`notice ${message.startsWith('Unable') || message.includes('missing') ? 'notice-error' : 'notice-success'}`} role="status">{message}</p>}
          <p className="form-switch">
            {register
              ? <>Already registered? <Link to={`/login?redirectTo=${encodeURIComponent(returnTo)}`}>Citizen login</Link></>
              : <>New here? <Link to={`/register?redirectTo=${encodeURIComponent(returnTo)}`}>Register as a citizen</Link></>}
          </p>
        </form>
      </section>
    </Layout>
  )
}

function StaffAuth() {
  const [mobile, setMobile] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showRecoveryHelp, setShowRecoveryHelp] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  const validMobile = isValidStaffMobile(mobile)

  async function handleSubmit(event) {
    event.preventDefault()
    if (!validMobile) {
      setMessage('Enter exactly 10 digits after the fixed +91 prefix.')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const { staff } = await signInStaff({ mobile, password })
      navigate(
        staff.is_main_system_admin === true && staff.role === 'administrator'
          ? '/admin-dashboard'
          : staff.role === 'nagarsevak'
            ? '/nagarsevak/dashboard'
            : '/staff/dashboard',
        { replace: true },
      )
    } catch (error) {
      setMessage(error.message || 'Unable to sign in with those credentials.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Layout>
      <section className="auth-page">
        <div className="auth-intro">
          <p className="eyebrow">Separate staff access</p>
          <h1>Municipal Staff Login</h1>
          <p>Staff and the Main System Administrator use their registered 10-digit mobile number and password here. Administrator access is verified securely after sign-in.</p>
        </div>
        <form className="form-card" onSubmit={handleSubmit} noValidate>
          <label className="field">
            <span>Registered mobile number</span>
            <span className={`staff-phone-input${Boolean(mobile) && !validMobile ? ' is-invalid' : ''}`}>
              <span className="staff-phone-prefix" aria-hidden="true">+91</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="username"
                placeholder="9876543210"
                pattern="[6-9][0-9]{9}"
                maxLength={13}
                value={mobile}
                onChange={event => setMobile(current => staffMobileDigitsFromInput(event.target.value, current))}
                aria-invalid={Boolean(mobile) && !validMobile}
                required
              />
            </span>
            {Boolean(mobile) && !validMobile
              ? <small className="field-error" role="alert">Enter exactly 10 digits after +91.</small>
              : <small className="field-hint">Enter exactly 10 digits. The +91 prefix is fixed.</small>}
          </label>
          <label className="field"><span>Password</span><span className="password-input-wrap"><input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /><button className="password-visibility" type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button></span></label>
          <button className="button button-primary form-submit" type="submit" disabled={busy || !mobile || !password}>{busy ? 'Please wait…' : 'Staff Login'} <ArrowRight size={18} /></button>
          <button className="text-button recovery-button" type="button" onClick={() => setShowRecoveryHelp(value => !value)}>Forgot password?</button>
          {showRecoveryHelp && <p className="notice" role="status">For security, staff password resets are handled by the Main System Administrator. Contact your authorized administrator; they can set a new password from Staff Management.</p>}
          {message && <p className="notice notice-error" role="alert">{message}</p>}
        </form>
      </section>
    </Layout>
  )
}

function AdminLogin() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [registrationAvailable, setRegistrationAvailable] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    let active = true
    getMainAdministratorSetupStatus()
      .then(result => {
        if (active) setRegistrationAvailable(result.available === true)
      })
      .catch(() => {
        if (active) setRegistrationAvailable(false)
      })
    return () => { active = false }
  }, [])

  async function handleSubmit(event) {
    event.preventDefault()
    setMessage('')
    if (!email.trim() || !password) {
      setMessage('Enter your administrator email and password.')
      return
    }

    setBusy(true)
    try {
      await signInMainAdministrator({ email: email.trim(), password })
      navigate('/admin-dashboard', { replace: true })
    } catch (error) {
      setMessage(error.message || 'Unable to sign in with those credentials.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Layout>
      <section className="auth-page admin-login-page">
        <div className="auth-intro">
          <p className="eyebrow">Secure administrator access</p>
          <h1>Main System Administrator Login</h1>
          <p>Sign in with the email address and password of the account promoted to Main System Administrator.</p>
        </div>
        <form className="form-card" onSubmit={handleSubmit} noValidate>
          <label className="field">
            <span>Email address</span>
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={event => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="field">
            <span>Password</span>
            <span className="password-input-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                required
              />
              <button
                className="password-visibility"
                type="button"
                onClick={() => setShowPassword(value => !value)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </span>
          </label>
          <button className="button button-primary form-submit" type="submit" disabled={busy || !email || !password}>
            {busy ? 'Please wait…' : 'Administrator Login'} <ArrowRight size={18} />
          </button>
          {message && <p className="notice notice-error" role="alert">{message}</p>}
          <p className="form-switch"><Link to="/staff-login">Municipal Staff Login</Link></p>
          {registrationAvailable && <p className="form-switch"><Link to="/admin-register">Register the first administrator</Link></p>}
        </form>
      </section>
    </Layout>
  )
}

function AdminSetup() {
  const [setupState, setSetupState] = useState({ status: 'checking' })
  const [values, setValues] = useState({
    email: '',
    password: '',
    setupKey: '',
  })
  const [showPassword, setShowPassword] = useState(false)
  const [showSetupKey, setShowSetupKey] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    getMainAdministratorSetupStatus()
      .then(result => {
        if (active) setSetupState({ status: result.available ? 'open' : result.reason || 'closed' })
      })
      .catch(error => {
        if (active) setSetupState({ status: error.code || 'unavailable', message: error.message })
      })
    return () => { active = false }
  }, [])

  function updateValue(field, value) {
    setValues(current => ({ ...current, [field]: value }))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (!values.email.trim() || !values.password || !values.setupKey) {
      setSetupState({
        status: 'open',
        message: 'Enter the existing citizen account email, password, and setup key.',
      })
      return
    }
    setBusy(true)
    setSetupState({ status: 'submitting' })
    try {
      const result = await setupMainAdministrator({
        email: values.email.trim(),
        password: values.password,
        setupKey: values.setupKey,
      })
      setSetupState({ status: 'success', message: result.message })
    } catch (error) {
      let status = error.status === 409 ? 'closed' : error.code || 'open'
      try {
        const latest = await getMainAdministratorSetupStatus()
        if (!latest.available) status = latest.reason || 'closed'
      } catch {
        status = error.status === 409 ? 'closed' : error.code || 'unavailable'
      }
      setSetupState({
        status,
        message: error.message || 'Unable to complete setup.',
      })
    } finally {
      setBusy(false)
    }
  }

  const setupStatus = String(setupState.status)
  const supabaseUnavailable = setupStatus.startsWith('SUPABASE_') ||
    setupStatus === 'supabase_unavailable'
  const apiUnavailable = ['API_UNREACHABLE', 'API_URL_MISSING', 'API_URL_INVALID'].includes(setupStatus)
  const authUnavailable = setupStatus.startsWith('AUTH_')
  const databaseUnavailable = setupStatus.startsWith('DATABASE_')

  return (
    <Layout>
      <section className="auth-page">
        <div className="auth-intro">
          <p className="eyebrow">One-time secure registration</p>
          <h1>Main System Administrator Registration</h1>
          <p>Promotes your existing confirmed Citizen account. No new Auth user is created, and setup closes permanently after promotion.</p>
        </div>
        <div className="form-card">
          {setupState.status === 'checking' || setupState.status === 'submitting' ? (
            <LoadingPage text={setupState.status === 'checking' ? 'Checking secure setup status…' : 'Promoting the existing account…'} />
          ) : setupState.status === 'success' ? (
            <>
              <h2>Promotion complete</h2>
              <p className="notice notice-success" role="status">{setupState.message}</p>
              <p>The existing Auth account, email, password, citizen profile, and UUID were preserved. Administrator setup is now permanently closed.</p>
              <Link className="button button-primary form-submit" to="/admin-login">Go to Administrator Login <ArrowRight size={18} /></Link>
            </>
          ) : setupState.status === 'open' ? (
            <form onSubmit={handleSubmit}>
              <p>Promotes your existing confirmed Citizen account; this page does not create an account or change its password.</p>
              <label className="field"><span>Existing citizen email address</span><input type="email" autoComplete="username" value={values.email} onChange={event => updateValue('email', event.target.value)} required /></label>
              <label className="field"><span>Citizen account password</span><span className="password-input-wrap"><input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={values.password} onChange={event => updateValue('password', event.target.value)} required /><button className="password-visibility" type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button></span></label>
              <label className="field"><span>One-time administrator setup key</span><span className="password-input-wrap"><input type={showSetupKey ? 'text' : 'password'} autoComplete="off" minLength={32} value={values.setupKey} onChange={event => updateValue('setupKey', event.target.value)} required /><button className="password-visibility" type="button" onClick={() => setShowSetupKey(value => !value)} aria-label={showSetupKey ? 'Hide setup key' : 'Show setup key'} aria-pressed={showSetupKey}>{showSetupKey ? <EyeOff size={19} /> : <Eye size={19} />}</button></span><small className="field-hint">Enter the key configured privately on the Express server. Never share it in chat.</small></label>
              {setupState.message && <p className="notice notice-error" role="alert">{setupState.message}</p>}
              <button className="button button-primary form-submit" type="submit" disabled={busy}>Promote Existing Account <ArrowRight size={18} /></button>
            </form>
          ) : (
            <>
              <h2>{setupState.status === 'closed'
                ? 'Initial setup is closed'
                : supabaseUnavailable
                  ? 'Supabase connection unavailable'
                  : databaseUnavailable
                    ? 'Administrator database setup failed'
                    : setupState.status === 'BACKEND_CONFIGURATION_MISSING'
                    ? 'Backend Supabase configuration unavailable'
                    : authUnavailable
                    ? 'Supabase Auth setup failed'
                    : apiUnavailable
                    ? 'Application API unavailable'
                    : 'Setup is unavailable'}</h2>
              <p className="notice notice-error" role="alert">{setupState.status === 'closed'
                ? setupState.message || 'A Main System Administrator already exists. This page cannot create or promote another account.'
                : setupState.status === 'in_progress'
                  ? 'An authorized initial administrator setup is already in progress. Registration is temporarily unavailable.'
                : setupState.message || 'The backend could not verify initial setup. Check its configuration and logs.'}</p>
              <Link className="button button-secondary" to="/admin-login">Go to Administrator Login</Link>
            </>
          )}
        </div>
      </section>
    </Layout>
  )
}

function LoadingPage({ text = 'Checking your secure session…' }) {
  return <div className="loading-page" role="status" aria-live="polite">{text}</div>
}

function RequireCitizen({ children }) {
  const location = useLocation()
  const [state, setState] = useState({ status: 'loading' })

  useEffect(() => {
    let active = true
    async function checkSession() {
      if (!isSupabaseConfigured) {
        if (active) setState({ status: 'error', message: 'Citizen services are not configured.' })
        return
      }
      try {
        const identity = await getCitizenIdentity()
        if (active) setState({ status: 'authorized', identity })
      } catch (error) {
        if (active) {
          if (error.code === 'NETWORK_ERROR') {
            setState({ status: 'error', message: error.message })
            return
          }
          setState({
            status: 'unauthorized',
            staff: error.code === 'STAFF_ACCOUNT',
            message: error.message,
          })
        }
      }
    }
    checkSession()
    return () => { active = false }
  }, [location.pathname])

  if (state.status === 'loading') return <LoadingPage />
  if (state.status === 'error') return <Layout><p className="notice notice-error page-message">{state.message}</p></Layout>
  if (state.status === 'unauthorized') {
    if (state.staff) return <Navigate to="/staff/dashboard" replace />
    const returnTo = `${location.pathname}${location.search}`
    return <Navigate to={`/login?redirectTo=${encodeURIComponent(returnTo)}`} replace />
  }
  return children
}

function RequireMainAdministrator({ children }) {
  const [state, setState] = useState({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    getAdminDashboard()
      .then(data => {
        if (!active) return
        if (data.staff?.is_main_system_admin !== true || data.staff?.role !== 'administrator') {
          setState({ status: 'unauthorized' })
          return
        }
        setState({ status: 'authorized' })
      })
      .catch(error => {
        if (!active) return
        if (error.status === 401 || error.status === 403) {
          setState({ status: 'unauthorized' })
          return
        }
        setState({ status: 'error', message: error.message || 'Unable to verify administrator access.' })
      })
    return () => { active = false }
  }, [attempt])

  if (state.status === 'loading') return <LoadingPage text="Verifying Main System Administrator access…" />
  if (state.status === 'unauthorized') return <Navigate to="/admin-login" replace />
  if (state.status === 'error') return <Layout><section className="result-card"><p className="eyebrow">Administrator access</p><h1>Access could not be verified</h1><p className="notice notice-error" role="alert">{state.message}</p><button className="button button-secondary" type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></section></Layout>
  return children
}

class AdminPageErrorBoundary extends Component {
  state = { hasError: false, diagnostic: null }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error, info) {
    const componentStack = info.componentStack || ''
    const componentLine = componentStack.split('\n').find(line => /(?:at|in)\s+[A-Z]/.test(line))
    const failedComponent = componentLine?.match(/(?:at|in)\s+([A-Z][A-Za-z0-9_$]*)/)?.[1] || 'Unknown component'
    const redact = value => String(value || '')
      .replace(/(authorization\s*[:=]\s*bearer)\s+[^\s,;]+/gi, '$1 [redacted]')
      .replace(/((?:password|access_token|refresh_token|service_role|apikey)\s*[:=]\s*)[^\s,;]+/gi, '$1[redacted]')
    const diagnostic = {
      errorName: error.name || 'Error',
      message: redact(error.message),
      stack: redact(error.stack),
      componentStack: redact(componentStack),
      failedComponent,
      route: this.props.route,
    }

    if (import.meta.env.DEV) {
      console.error('Administrator subpage render failed.', diagnostic)
    }
    this.setState({ diagnostic })
  }

  render() {
    if (this.state.hasError) {
      const diagnostic = this.state.diagnostic
      return (
        <section className="result-card" role="alert">
          <p className="eyebrow">Administrator page</p>
          <h1>This page could not be displayed</h1>
          <p className="notice notice-error">A rendering error occurred. Your administrator navigation is still available; retry this page or choose another section.</p>
          {import.meta.env.DEV && diagnostic && <details className="admin-error-diagnostic">
            <summary>Development error details</summary>
            <p><strong>Route:</strong> {diagnostic.route}</p>
            <p><strong>Component:</strong> {diagnostic.failedComponent}</p>
            <p><strong>{diagnostic.errorName}:</strong> {diagnostic.message}</p>
            <pre>{diagnostic.stack}</pre>
            <pre>{diagnostic.componentStack}</pre>
          </details>}
          <button className="button button-secondary" type="button" onClick={() => this.setState({ hasError: false, diagnostic: null })}>Retry</button>
        </section>
      )
    }
    return this.props.children
  }
}

function AdminNavigation() {
  return (
    <nav className="admin-console-nav" aria-label="Administrator sections">
      <NavLink to="/admin-dashboard" end>Overview</NavLink>
      <NavLink to="/admin-dashboard/complaints">All Complaints</NavLink>
      <NavLink to="/admin-dashboard/complaint-categories">Complaint Category Management</NavLink>
      <NavLink to="/admin-dashboard/staff">Staff Management</NavLink>
      <NavLink to="/admin-dashboard/departments">Department Management</NavLink>
      <NavLink to="/admin-dashboard/wards">Ward Management</NavLink>
      <NavLink to="/admin-dashboard/reports">Reports and Analytics</NavLink>
      <NavLink to="/admin-dashboard/users">User Management</NavLink>
      <NavLink to="/admin-dashboard/audit-logs">Audit Logs</NavLink>
      <NavLink to="/admin-dashboard/settings">System Settings</NavLink>
    </nav>
  )
}

function AdminRouteLayout() {
  const { pathname } = useLocation()
  return (
    <AdminShellContext.Provider value={true}>
      <Layout isAdminShell>
        <AdminNavigation />
        <AdminPageErrorBoundary key={pathname} route={pathname}>
          <Outlet />
        </AdminPageErrorBoundary>
      </Layout>
    </AdminShellContext.Provider>
  )
}

function NotFound() {
  return (
    <Layout>
      <section className="result-card">
        <p className="eyebrow">Page not found</p>
        <h1>We could not find that page</h1>
        <p>The address may be incorrect or the page may have moved.</p>
        <Link className="button button-secondary" to="/">Return to the home page</Link>
      </section>
    </Layout>
  )
}

function LocationPicker({ coordinates, onPick }) {
  useMapEvents({
    click(event) {
      onPick({ latitude: event.latlng.lat, longitude: event.latlng.lng, source: 'manual_pin', accuracy: null })
    },
  })
  return coordinates?.latitude && coordinates?.longitude
    ? <CircleMarker center={[coordinates.latitude, coordinates.longitude]} radius={8} pathOptions={{ color: '#116553', fillColor: '#20a17c', fillOpacity: 0.9 }} />
    : null
}

function ComplaintForm() {
  const [categoryId, setCategoryId] = useState('')
  const [subcategoryId, setSubcategoryId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [photos, setPhotos] = useState([])
  const [photoPreviews, setPhotoPreviews] = useState([])
  const [formattedAddress, setFormattedAddress] = useState('')
  const [coordinates, setCoordinates] = useState(null)
  const [configuration, setConfiguration] = useState({ categories: [], subcategories: [], wards: [] })
  const [locationError, setLocationError] = useState('')
  const [exifStatus, setExifStatus] = useState('not_processed')
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [locating, setLocating] = useState(false)
  const [message, setMessage] = useState('')
  const [submitted, setSubmitted] = useState(null)
  const navigate = useNavigate()

  useEffect(() => {
    let active = true
    getComplaintConfiguration()
      .then(data => { if (active) setConfiguration(data) })
      .catch(error => { if (active) setMessage(error.message) })
    return () => { active = false }
  }, [])

  useEffect(() => () => photoPreviews.forEach(preview => URL.revokeObjectURL(preview)), [photoPreviews])

  async function handlePhotoChange(event) {
    const selected = [...(event.target.files || [])]
    if (selected.length > 5) {
      setPhotos([])
      setErrors(current => ({ ...current, photos: 'Upload no more than five photographs.' }))
      event.target.value = ''
      return
    }
    for (const photo of selected) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) || !photo.size || photo.size > 5 * 1024 * 1024) {
        setPhotos([])
        setErrors(current => ({ ...current, photos: 'Choose JPEG, PNG, or WebP photographs smaller than 5 MB each.' }))
        event.target.value = ''
        return
      }
    }
    setErrors(current => ({ ...current, photos: '' }))
    setPhotos(selected)
    setPhotoPreviews(selected.map(photo => URL.createObjectURL(photo)))

    for (const photo of selected) {
      try {
        const metadata = await exifr.parse(photo, { gps: true })
        if (Number.isFinite(metadata?.latitude) && Number.isFinite(metadata?.longitude)) {
          setExifStatus('found')
          setCoordinates({ latitude: metadata.latitude, longitude: metadata.longitude, source: 'image_exif', accuracy: null })
          setLocationError('')
          return
        }
        setExifStatus(metadata ? 'missing' : 'not_processed')
      } catch {
        setExifStatus('invalid')
      }
    }
  }

  function requestLocation() {
    setLocationError('')
    if (!navigator.geolocation) {
      setLocationError('Location is not supported. Select the pin manually.')
      return
    }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      position => {
        setLocating(false)
        const { latitude, longitude, accuracy } = position.coords
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
          setLocationError('Invalid browser coordinates. Select the pin manually.')
          return
        }
        setCoordinates({ latitude, longitude, accuracy: Number.isFinite(accuracy) ? accuracy : null, source: 'device_gps' })
      },
      error => {
        setLocating(false)
        const reasons = {
          1: 'Location permission was denied. Select the pin manually or allow browser location.',
          2: 'Your location could not be determined. Select the pin manually.',
          3: 'Location lookup timed out. Select the pin manually or retry.',
        }
        setLocationError(reasons[error.code] || 'Unable to get location. Select the pin manually.')
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    )
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setMessage('')
    const nextErrors = {}
    if (!categoryId) nextErrors.category = 'Choose a complaint category.'
    if (!subcategoryId) nextErrors.subcategory = 'Choose a complaint subcategory.'
    if (title.trim().length < 5 || title.trim().length > 160) nextErrors.title = 'Title must be 5–160 characters.'
    if (description.trim().length < 10 || description.trim().length > 5000) nextErrors.description = 'Description must be 10–5000 characters.'
    if (!photos.length) nextErrors.photos = 'Upload at least one photograph.'
    if (!coordinates?.latitude || !coordinates?.longitude) nextErrors.location = 'Confirm a location with EXIF, device GPS, or map pin.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    const ward = configuration.wards[0]
    if (!ward) {
      setMessage('The active pilot ward is not available.')
      return
    }
    setBusy(true)
    try {
      const complaint = await submitComplaint({ title, categoryId, subcategoryId, description, photos, wardId: ward.id, formattedAddress, coordinates })
      setSubmitted(complaint)
    } catch (error) {
      setMessage(error.message || 'Unable to submit your complaint.')
    } finally {
      setBusy(false)
    }
  }

  if (submitted) {
    return (
      <Layout>
        <section className="result-card" aria-labelledby="submission-success">
          <CheckCircle2 size={42} className="success-icon" />
          <p className="eyebrow">Complaint submitted</p>
          <h1 id="submission-success">Thank you for reporting this issue.</h1>
          <p>Your reference number is:</p>
          <code className="complaint-reference">{submitted.reference_number || submitted.id}</code>
          <div className="result-actions">
            <Link className="button button-primary" to={`/complaints/${encodeURIComponent(submitted.id)}`}>View complaint status <ArrowRight size={18} /></Link>
            <button className="button button-secondary" type="button" onClick={() => navigate('/')}>Return home</button>
          </div>
        </section>
      </Layout>
    )
  }

  const subcategories = configuration.subcategories.filter(row => row.category_id === categoryId)
  const selectedCategory = configuration.categories.find(row => row.id === categoryId)
  const center = coordinates?.latitude && coordinates?.longitude ? [coordinates.latitude, coordinates.longitude] : [19.2967, 73.0631]

  return (
    <Layout>
      <section className="form-page">
        <div className="page-heading"><p className="eyebrow">Citizen services · Ward No. 06</p><h1>Report a civic problem</h1><p>Upload photographs, confirm the location, and describe the issue.</p></div>
        <form className="form-card complaint-form" onSubmit={handleSubmit} noValidate>
          <label className="field"><span>Complaint title</span><input value={title} onChange={event => setTitle(event.target.value)} maxLength={160} required />{errors.title && <small className="field-error">{errors.title}</small>}</label>
          <label className="field"><span>Complaint category</span><select value={categoryId} onChange={event => { setCategoryId(event.target.value); setSubcategoryId('') }} required><option value="">Select a category</option>{configuration.categories.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}</select>{selectedCategory && <small className="field-hint">Responsible department: {selectedCategory.department?.name_mr || selectedCategory.department?.name || 'Department unavailable'}</small>}{errors.category && <small className="field-error">{errors.category}</small>}</label>
          <label className="field"><span>Complaint subcategory</span><select value={subcategoryId} onChange={event => setSubcategoryId(event.target.value)} required disabled={!categoryId}><option value="">Select a subcategory</option>{subcategories.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}</select>{errors.subcategory && <small className="field-error">{errors.subcategory}</small>}</label>
          <label className="field"><span>Detailed description</span><textarea value={description} onChange={event => setDescription(event.target.value)} rows={6} maxLength={5000} required /><small className="field-hint">10–5000 characters · {description.length}/5000</small>{errors.description && <small className="field-error">{errors.description}</small>}</label>
          <div className="field"><span id="photo-label">Photographs <b className="required-mark">Required</b></span><label className="upload-control" htmlFor="complaint-photos"><ImagePlus size={22} /><span>{photos.length ? `${photos.length} photo(s) selected` : 'Choose 1–5 photos (JPEG, PNG, WebP · 5 MB each)'}</span><input id="complaint-photos" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handlePhotoChange} /></label>{photoPreviews.length > 0 && <div className="photo-preview-grid">{photoPreviews.map((preview, index) => <img className="photo-preview" src={preview} alt={`Complaint photograph ${index + 1}`} key={preview} />)}</div>}<small className="field-hint">Photo GPS status: {exifStatus.replace('_', ' ')}</small>{errors.photos && <small className="field-error">{errors.photos}</small>}</div>
          <div className="field location-field"><span>Location confirmation <b className="required-mark">Required</b></span><p className="field-hint">The final pin is the complaint location only after confirmation.</p><label className="field"><span>Landmark or formatted address</span><input value={formattedAddress} onChange={event => setFormattedAddress(event.target.value)} maxLength={300} placeholder="Nearby landmark or address" /></label>{coordinates && <div className="coordinates" role="status"><MapPin size={18} /><span>{coordinates.latitude.toFixed(6)}, {coordinates.longitude.toFixed(6)} · {coordinates.source.replace('_', ' ')}</span></div>}{locationError && <p className="field-error" role="alert">{locationError}</p>}{errors.location && <small className="field-error">{errors.location}</small>}<button className="button button-secondary location-retry" type="button" onClick={requestLocation} disabled={locating}><RefreshCw size={16} /> {locating ? 'Getting location…' : 'Use device location'}</button><div className="complaint-map"><MapContainer center={center} zoom={14} scrollWheelZoom={false}><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" /><LocationPicker coordinates={coordinates} onPick={setCoordinates} /></MapContainer></div></div>
          <p className="privacy-note">Complaint photographs remain private. The final location is linked to your authenticated citizen account.</p>
          <button className="button button-primary form-submit" type="submit" disabled={busy || locating}>{busy ? 'Submitting…' : 'Submit complaint'} <ArrowRight size={18} /></button>
          {message && <p className="notice notice-error" role="alert">{message}</p>}
        </form>
      </section>
    </Layout>
  )
}

function LegacyComplaintForm() {
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [photo, setPhoto] = useState(null)
  const [coordinates, setCoordinates] = useState(null)
  const [locationError, setLocationError] = useState('')
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [locating, setLocating] = useState(false)
  const [message, setMessage] = useState('')
  const [draftComplaintId, setDraftComplaintId] = useState(null)
  const [submittedId, setSubmittedId] = useState(null)
  const [photoPreview, setPhotoPreview] = useState('')
  const photoPreviewRef = useRef('')
  const navigate = useNavigate()

  useEffect(() => {
    return () => {
      if (photoPreviewRef.current) URL.revokeObjectURL(photoPreviewRef.current)
    }
  }, [])

  function updatePhoto(file) {
    if (photoPreviewRef.current) URL.revokeObjectURL(photoPreviewRef.current)
    photoPreviewRef.current = file ? URL.createObjectURL(file) : ''
    setPhotoPreview(photoPreviewRef.current)
    setPhoto(file)
  }

  function requestLocation() {
    setLocationError('')
    if (!navigator.geolocation) {
      setLocationError('Location is not supported by this browser. Use a device with location support to continue.')
      return
    }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      position => {
        const { latitude, longitude, accuracy } = position.coords
        setLocating(false)
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
          setCoordinates(null)
          setLocationError('The browser returned invalid coordinates. Please try again.')
          return
        }
        setCoordinates({ latitude, longitude, accuracy })
      },
      error => {
        setLocating(false)
        setCoordinates(null)
        const reasons = {
          1: 'Location permission was denied. Allow location access in your browser settings, then retry.',
          2: 'Your location could not be determined. Move to an area with a better signal and retry.',
          3: 'Location lookup timed out. Please retry.',
        }
        setLocationError(reasons[error.code] || 'Unable to get your location. Please retry.')
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    )
  }

  function handlePhotoChange(event) {
    const selected = event.target.files?.[0] || null
    setErrors(current => ({ ...current, photo: '' }))
    if (!selected) {
      updatePhoto(null)
      return
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(selected.type)) {
      updatePhoto(null)
      setErrors(current => ({ ...current, photo: 'Choose a JPEG, PNG, or WebP image.' }))
      event.target.value = ''
      return
    }
    if (selected.size <= 0 || selected.size > 5 * 1024 * 1024) {
      updatePhoto(null)
      setErrors(current => ({ ...current, photo: 'Photo must be smaller than 5 MB.' }))
      event.target.value = ''
      return
    }
    updatePhoto(selected)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setMessage('')
    const nextErrors = {}
    if (!category) nextErrors.category = 'Choose a complaint category.'
    if (description.trim().length < 10 || description.trim().length > 5000) {
      nextErrors.description = 'Description must be 10–5000 characters.'
    }
    if (!photo) nextErrors.photo = 'A photograph is required.'
    if (!coordinates) nextErrors.location = 'Capture your location before submitting.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    setBusy(true)
    try {
      const complaint = await submitComplaint({
        category,
        description: description.trim(),
        photo,
        coordinates,
        draftComplaintId,
      })
      setSubmittedId(complaint.id)
      setDraftComplaintId(null)
    } catch (error) {
      if (error.complaintId) setDraftComplaintId(error.complaintId)
      setMessage(error.message || 'Unable to submit your complaint.')
    } finally {
      setBusy(false)
    }
  }

  if (submittedId) {
    return (
      <Layout>
        <section className="result-card" aria-labelledby="submission-success">
          <CheckCircle2 size={42} className="success-icon" />
          <p className="eyebrow">Complaint submitted</p>
          <h1 id="submission-success">Thank you for reporting this issue.</h1>
          <p>Your reference ID is:</p>
          <code className="complaint-reference">{submittedId}</code>
          <div className="result-actions">
            <Link className="button button-primary" to={`/complaints/${submittedId}`}>View complaint status <ArrowRight size={18} /></Link>
            <button className="button button-secondary" type="button" onClick={() => navigate('/')}>Return home</button>
          </div>
        </section>
      </Layout>
    )
  }

  return (
    <Layout>
      <section className="form-page">
        <div className="page-heading">
          <p className="eyebrow">Citizen services · Ward No. 06</p>
          <h1>Report a civic problem</h1>
          <p>Share the details and a geotagged photo so the concern can be reviewed. Department routing is pending analysis.</p>
        </div>
        <form className="form-card complaint-form" onSubmit={handleSubmit} noValidate>
          <label className="field">
            <span>Complaint category</span>
            <select value={category} onChange={event => setCategory(event.target.value)} aria-invalid={Boolean(errors.category)} required>
              <option value="">Select a category</option>
              {complaintCategories.map(option => <option value={option} key={option}>{option}</option>)}
            </select>
            {errors.category && <small className="field-error">{errors.category}</small>}
          </label>
          <label className="field">
            <span>Complaint description</span>
            <textarea value={description} onChange={event => setDescription(event.target.value)} rows={6} maxLength={5000} placeholder="Describe the issue and where it is visible." aria-invalid={Boolean(errors.description)} required />
            <small className="field-hint">10–5000 characters · {description.length}/5000</small>
            {errors.description && <small className="field-error">{errors.description}</small>}
          </label>
          <div className="field">
            <span id="photo-label">Photograph <b className="required-mark">Required</b></span>
            <label className="upload-control" htmlFor="complaint-photo">
              <ImagePlus size={22} />
              <span>{photo ? photo.name : 'Choose a photo (JPEG, PNG, WebP · up to 5 MB)'}</span>
              <input id="complaint-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoChange} aria-labelledby="photo-label" required />
            </label>
            {photoPreview && <img className="photo-preview" src={photoPreview} alt="Preview of the selected complaint photograph" />}
            {errors.photo && <small className="field-error">{errors.photo}</small>}
          </div>
          <div className="field location-field">
            <span>Location information <b className="required-mark">Required</b></span>
            <p className="field-hint">Allow browser location access to record the complaint coordinates. We do not guess or fill in a location.</p>
            {coordinates
              ? <div className="coordinates" role="status">
                  <MapPin size={18} />
                  <span>Latitude {coordinates.latitude.toFixed(6)}, longitude {coordinates.longitude.toFixed(6)}</span>
                </div>
              : <p className="location-pending">Location has not been captured.</p>}
            {locationError && <p className="field-error" role="alert">{locationError}</p>}
            {errors.location && <small className="field-error">{errors.location}</small>}
            <button className="button button-secondary location-retry" type="button" onClick={requestLocation} disabled={locating}>
              <RefreshCw size={16} /> {locating ? 'Getting location…' : coordinates ? 'Update location' : 'Capture my location'}
            </button>
          </div>
          <p className="privacy-note">Your complaint details, photo, and coordinates are stored with your authenticated account. Contact details are not included in the complaint submission.</p>
          <button className="button button-primary form-submit" type="submit" disabled={busy || locating}>
            {busy ? 'Submitting…' : 'Submit complaint'} <ArrowRight size={18} />
          </button>
          {message && (
            <p className="notice notice-error" role="alert">
              {message}
              {draftComplaintId && <> An incomplete record was created with ID <code>{draftComplaintId}</code>. Retry to finish attaching the required photo; it has not been reported as complete.</>}
            </p>
          )}
        </form>
      </section>
    </Layout>
  )
}

function ComplaintDetails() {
  const { pathname } = useLocation()
  const complaintId = pathname.split('/').filter(Boolean).at(-1)
  const [state, setState] = useState({ status: 'loading' })

  useEffect(() => {
    let active = true
    getComplaint(complaintId)
      .then(complaint => { if (active) setState({ status: 'loaded', complaint }) })
      .catch(error => { if (active) setState({ status: 'error', message: error.message }) })
    return () => { active = false }
  }, [complaintId])

  if (state.status === 'loading') return <Layout><LoadingPage text="Loading complaint status…" /></Layout>
  if (state.status === 'error') {
    return <Layout><section className="result-card"><p className="notice notice-error" role="alert">{state.message}</p><Link className="button button-secondary" to="/complaints/new">Back to complaints</Link></section></Layout>
  }

  const { complaint } = state
  return (
    <Layout>
      <section className="details-card">
        <p className="eyebrow">Complaint status</p>
        <h1>{complaint.category}</h1>
        <p className="status-pill">{complaint.status.replaceAll('_', ' ')}</p>
        <dl className="details-list">
          <div><dt>Reference number</dt><dd>{complaint.reference_number || complaint.id}</dd></div>
          <div><dt>Title</dt><dd>{complaint.title}</dd></div>
          <div><dt>Submitted</dt><dd>{new Date(complaint.submitted_at || complaint.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</dd></div>
          <div><dt>SLA deadline</dt><dd>{complaint.sla_due_at ? `${new Date(complaint.sla_due_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : 'Not available'}</dd></div>
          <div><dt>SLA status</dt><dd>{complaint.sla_status || 'active'}</dd></div>
          <div><dt>Ward</dt><dd>Ward No. 06</dd></div>
          <div><dt>Description</dt><dd>{complaint.description}</dd></div>
          <div><dt>Location</dt><dd>{Number(complaint.latitude).toFixed(6)}, {Number(complaint.longitude).toFixed(6)} · {complaint.location_source?.replace('_', ' ') || 'not recorded'}</dd></div>
          {complaint.formatted_address && <div><dt>Address or landmark</dt><dd>{complaint.formatted_address}</dd></div>}
          {complaint.resolution_remarks && <div><dt>Resolution details</dt><dd>{complaint.resolution_remarks}</dd></div>}
        </dl>
        {complaint.latitude != null && complaint.longitude != null && (
          <div className="complaint-map"><MapContainer center={[Number(complaint.latitude), Number(complaint.longitude)]} zoom={15} scrollWheelZoom={false}><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" /><CircleMarker center={[Number(complaint.latitude), Number(complaint.longitude)]} radius={8} pathOptions={{ color: '#116553', fillColor: '#20a17c', fillOpacity: 0.9 }} /></MapContainer></div>
        )}
        {complaint.history?.length > 0 && <><h2>Status timeline</h2><ol className="status-timeline">{complaint.history.map(item => <li key={item.id}><strong>{item.new_status.replaceAll('_', ' ')}</strong><span>{new Date(item.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</span>{item.note && <p>{item.note}</p>}</li>)}</ol></>}
        <Link className="button button-secondary" to="/complaints/new">Report another problem</Link>
      </section>
    </Layout>
  )
}

function TrackComplaint() {
  const [id, setId] = useState('')
  const navigate = useNavigate()
  return (
    <Layout>
      <section className="auth-page">
        <div className="auth-intro"><p className="eyebrow">Citizen access</p><h1>Track a complaint</h1><p>Sign in to view the status of a complaint linked to your account.</p></div>
        <form className="form-card" onSubmit={event => { event.preventDefault(); if (id.trim()) navigate(`/complaints/${encodeURIComponent(id.trim())}`) }}>
          <label className="field"><span>Complaint reference ID</span><input value={id} onChange={event => setId(event.target.value.trim())} required /></label>
          <button className="button button-primary form-submit" type="submit" disabled={!id.trim()}>View status <ArrowRight size={18} /></button>
          <p className="form-switch"><Link to="/login">Sign in to your citizen account</Link></p>
        </form>
      </section>
    </Layout>
  )
}

function NagarsevakDashboard() {
  const [state, setState] = useState({ status: 'loading', complaints: [], departments: [], wards: [], staff: null, stats: {} })
  const [filters, setFilters] = useState({ search: '', department: '', status: '', sla: '' })
  const navigate = useNavigate()

  useEffect(() => {
    let active = true
    getStaffDashboard()
      .then(data => {
        if (!active) return
        if (data.staff?.role !== 'nagarsevak' || data.staff?.is_nagarsevak !== true || data.staff?.is_main_system_admin === true) {
          setState({ status: 'error', message: 'Nagarsevak oversight access is required.' })
          return
        }
        setState({ status: 'loaded', ...data })
      })
      .catch(error => { if (active) setState({ status: 'error', message: error.message }) })
    return () => { active = false }
  }, [])

  if (state.status === 'loading') return <Layout><LoadingPage text="Loading Nagarsevak oversight…" /></Layout>
  if (state.status === 'error') return <Layout><section className="result-card"><p className="eyebrow">Nagarsevak oversight</p><h1>Access could not be verified</h1><p className="notice notice-error" role="alert">{state.message}</p><button className="button button-secondary" type="button" onClick={() => navigate('/staff-login')}>Return to staff login</button></section></Layout>

  const search = filters.search.trim().toLocaleLowerCase()
  const visible = state.complaints.filter(complaint => {
    const matchesSearch = !search || [complaint.reference_number, complaint.title, complaint.description, complaint.category, complaint.subcategory].join(' ').toLocaleLowerCase().includes(search)
    const matchesDepartment = !filters.department || complaint.department_id === filters.department
    const matchesStatus = !filters.status || complaint.status === filters.status
    const matchesSla = !filters.sla || complaint.sla_status === filters.sla
    return matchesSearch && matchesDepartment && matchesStatus && matchesSla
  })
  const authorizedWards = state.wards.map(ward => `Ward ${String(ward.ward_number).padStart(2, '0')}`).join(', ') || 'No ward assigned'
  const overdueCount = state.complaints.filter(complaint => complaint.sla_status === 'overdue' || (complaint.sla_due_at && new Date(complaint.sla_due_at).getTime() < Date.now() && !['resolved', 'closed', 'rejected'].includes(complaint.status))).length
  const breachedCount = state.complaints.filter(complaint =>
    Boolean(complaint.breached_at) || Boolean(complaint.escalation_status && complaint.escalation_status !== 'none'),
  ).length

  return (
    <Layout>
      <section className="details-card staff-dashboard nagarsevak-dashboard">
        <p className="eyebrow">Organization-wide oversight · Read only</p>
        <h1>Nagarsevak Oversight Dashboard</h1>
        <p>Complaints from all departments are visible only in assigned active wards. Authorized wards: <strong>{authorizedWards}</strong></p>
        <div className="work-stat-grid">
          {[['Total complaints', state.complaints.length], ['New complaints', state.complaints.filter(row => row.status === 'submitted' || row.status === 'pending_review').length], ['In progress', state.complaints.filter(row => row.status === 'in_progress').length], ['Resolved', state.complaints.filter(row => row.status === 'resolved' || row.status === 'closed').length], ['Overdue', overdueCount], ['SLA breached', breachedCount]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </div>

        <h2>Department performance</h2>
        <div className="department-statistics">
          {state.departments.map(department => {
            const rows = state.complaints.filter(complaint => complaint.department_id === department.id)
            const resolved = rows.filter(row => row.status === 'resolved' || row.status === 'closed').length
            const breached = rows.filter(row =>
              Boolean(row.breached_at) || Boolean(row.escalation_status && row.escalation_status !== 'none'),
            ).length
            const pending = rows.filter(row => !['resolved', 'closed', 'rejected'].includes(row.status)).length
            const percentage = rows.length ? Math.round(resolved * 100 / rows.length) : 0
            return <p key={department.id}><strong>{department.name_mr || department.name}</strong> · Total {rows.length} · Pending {pending} · Resolved {resolved} · Breached {breached} · Resolution {percentage}%</p>
          })}
        </div>

        <h2>Complaint monitoring</h2>
        <div className="queue-filters nagarsevak-filters">
          <label className="field"><span>Search</span><input value={filters.search} onChange={event => setFilters(current => ({ ...current, search: event.target.value }))} /></label>
          <label className="field"><span>Department</span><select value={filters.department} onChange={event => setFilters(current => ({ ...current, department: event.target.value }))}><option value="">All departments</option>{state.departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label>
          <label className="field"><span>Status</span><select value={filters.status} onChange={event => setFilters(current => ({ ...current, status: event.target.value }))}><option value="">All statuses</option>{['submitted','assigned','accepted','in_progress','resolved','closed','pending_review','reopened','rejected'].map(status => <option key={status} value={status}>{status.replaceAll('_',' ')}</option>)}</select></label>
          <label className="field"><span>SLA status</span><select value={filters.sla} onChange={event => setFilters(current => ({ ...current, sla: event.target.value }))}><option value="">All SLA states</option><option value="active">Active</option><option value="met">Met</option><option value="overdue">Overdue</option><option value="paused">Paused</option></select></label>
        </div>

        <div className="work-queue">
          {visible.length ? visible.map(complaint => {
            const department = state.departments.find(row => row.id === complaint.department_id)
            const ward = state.wards.find(row => row.id === complaint.ward_id)
            return <article className="work-card" key={complaint.id}><h3>{complaint.reference_number || complaint.id}</h3><p>{complaint.title || complaint.category}</p><dl className="work-meta"><div><dt>Department</dt><dd>{department?.name || 'Pending routing'}</dd></div><div><dt>Ward</dt><dd>{ward ? `Ward ${String(ward.ward_number).padStart(2,'0')}` : 'Not recorded'}</dd></div><div><dt>Status</dt><dd>{complaint.status.replaceAll('_',' ')}</dd></div><div><dt>SLA</dt><dd>{complaint.sla_status || 'Not recorded'}</dd></div><div><dt>Deadline</dt><dd>{complaint.sla_due_at ? new Date(complaint.sla_due_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST' : 'Not set'}</dd></div><div><dt>Escalation</dt><dd>{(complaint.escalation_status || 'none').replaceAll('_',' ')}</dd></div><div><dt>Last escalated</dt><dd>{complaint.last_escalated_at ? new Date(complaint.last_escalated_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST' : 'Not escalated'}</dd></div></dl>{complaint.latitude != null && complaint.longitude != null && <div className="complaint-map"><MapContainer center={[Number(complaint.latitude), Number(complaint.longitude)]} zoom={14} scrollWheelZoom={false}><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" /><CircleMarker center={[Number(complaint.latitude), Number(complaint.longitude)]} radius={7} pathOptions={{ color: '#116553', fillColor: '#20a17c', fillOpacity: 0.9 }} /></MapContainer></div>}</article>
          }) : <p className="field-hint">No complaints match the selected oversight filters.</p>}
        </div>
      </section>
    </Layout>
  )
}

function StaffDashboard({ administratorOnly = false, section = 'overview' }) {
  const [state, setState] = useState({ status: 'loading' })
  const [onlyAssigned, setOnlyAssigned] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [logoutError, setLogoutError] = useState('')
  const navigate = useNavigate()

  useEffect(() => {
    let active = true
    const loadDashboard = administratorOnly
      ? getAdminDashboard
      : getStaffDashboard
    loadDashboard()
      .then(data => {
        if (!active) return
        if (administratorOnly && (
          data.staff.is_main_system_admin !== true ||
          data.staff.role !== 'administrator'
        )) {
          setState({ status: 'error', message: 'Main System Administrator access is required.' })
          return
        }
        setState({ status: 'authorized', ...data })
      })
      .catch(error => {
        if (active) setState({ status: 'error', message: error.message || 'Unable to verify staff authorization.' })
      })
    return () => { active = false }
  }, [administratorOnly, attempt])

  async function runAction(complaintId, action) {
    setState(current => ({ ...current, busyId: complaintId, actionMessage: '' }))
    try {
      await takeComplaintAction(complaintId, action)
      const data = administratorOnly ? await getAdminDashboard() : await getStaffDashboard()
      setState({ status: 'authorized', ...data, actionMessage: 'Complaint activity recorded.' })
    } catch (error) {
      setState(current => ({ ...current, busyId: null, actionMessage: error.message }))
    }
  }

  async function openComplaintPhoto(complaintId) {
    try {
      const signedUrl = await getStaffComplaintPhotoUrl(complaintId)
      setState(current => ({
        ...current,
        photoLinks: { ...current.photoLinks, [complaintId]: signedUrl },
      }))
    } catch (error) {
      setState(current => ({ ...current, actionMessage: error.message || 'Unable to open this authorized complaint photo.' }))
    }
  }

  async function signOutAndNavigate(path) {
    setLogoutError('')
    try {
      await signOutStaff()
      navigate(path, { replace: true })
    } catch (error) {
      setLogoutError(error.message || 'Unable to revoke the staff session.')
    }
  }

  const visibleComplaints = state.status === 'authorized'
    ? state.complaints.filter(complaint =>
      !onlyAssigned || complaint.assignments.some(assignment =>
        assignment.staff_user_id === state.staff.user_id && !assignment.unassigned_at,
      ),
    )
    : []

  if (administratorOnly && state.status === 'authorized' &&
      (state.staff.is_main_system_admin !== true || state.staff.role !== 'administrator')) {
    return <Layout><LoadingPage text="Verifying administrator authorization…" /></Layout>
  }

  if (!administratorOnly && state.status === 'authorized' &&
      state.staff.is_main_system_admin === true && state.staff.role === 'administrator') {
    return <Navigate to="/admin-dashboard" replace />
  }

  if (state.status === 'loading') return <Layout><LoadingPage text="Verifying staff authorization…" /></Layout>
  if (state.status !== 'authorized') {
    return (
      <Layout>
        <section className="result-card">
          <p className="eyebrow">{administratorOnly ? 'Administrator access' : 'Staff access'}</p>
          <h1>{administratorOnly ? 'Dashboard data could not be loaded' : 'Access could not be verified'}</h1>
          <p className="notice notice-error" role="alert">{state.message}</p>
          {administratorOnly
            ? <button className="button button-secondary" type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button>
            : <button className="button button-secondary" type="button" onClick={() => signOutAndNavigate('/staff-login')}>Return to staff login</button>}
        </section>
      </Layout>
    )
  }

  return (
    <Layout>
      <section className="details-card staff-dashboard">
        <p className="eyebrow">{administratorOnly ? 'Global administrator access' : 'Authorized staff dashboard'}</p>
        <h1>{administratorOnly
          ? section === 'complaints' ? 'Complete Complaint Management'
            : section === 'reports' ? 'Administrative Reports and Analytics'
            : 'Main System Administrator Dashboard'
          : 'Complaint Work Queue'}</h1>
        <p>{administratorOnly
          ? 'Global access to departments, wards, complaints, and staff administration is verified by the server and database.'
          : 'Complaint records are limited by your active department, ward, and database-authorized permissions.'}</p>
        <dl className="details-list" id={administratorOnly ? 'admin-overview' : undefined}>
          <div><dt>Staff member</dt><dd>{state.staff.full_name_mr || state.staff.full_name_en || state.staff.staff_id || 'Municipal staff'}</dd></div>
          <div><dt>Role</dt><dd>{state.staff.is_main_system_admin ? 'Main System Administrator' : STAFF_ROLE_LABELS[state.staff.role] || state.staff.role}</dd></div>
          <div><dt>Designation</dt><dd>{state.staff.designation_mr || state.staff.designation_en || 'Not recorded'}</dd></div>
          <div><dt>Department</dt><dd>{state.staff.is_main_system_admin ? 'Not applicable (global administrator)' : state.departments.find(department => department.id === state.staff.department_id)?.name || 'Not assigned'}</dd></div>
          <div><dt>Authorized wards</dt><dd>{state.staff.is_main_system_admin ? 'All wards' : state.staff.authorized_wards?.length ? state.staff.authorized_wards.map(ward => `Ward ${String(ward.ward_number).padStart(2, '0')}`).join(', ') : 'None assigned'}</dd></div>
          <div><dt>Reporting officer</dt><dd>{state.staff.reportsTo?.full_name_mr || state.staff.reportsTo?.full_name_en || state.staff.reportsTo?.staff_id || 'Not configured'}</dd></div>
        </dl>
        <div className="work-stat-grid" id={administratorOnly ? 'admin-reports' : undefined}>
          {[['Assigned to me', state.stats.assigned], ['Pending', state.stats.pending], ['Submitted', state.stats.submitted], ['In progress', state.stats.in_progress], ['Resolved', state.stats.resolved], ['Overdue', state.stats.overdue], ['Visible total', state.stats.total]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </div>
        {state.staff.is_main_system_admin && state.complaints.length > 0 && <div className="department-statistics"><h2>Department complaint counts</h2>{state.departments.map(department => {
          const count = state.complaints.filter(complaint => complaint.department_id === department.id).length
          return <p key={department.id}><strong>{department.name_mr}</strong> · {department.name}: {count}</p>
        })}{state.complaints.some(complaint => !complaint.department_id) && <p><strong>Unrouted (manual review required)</strong>: {state.complaints.filter(complaint => !complaint.department_id).length}</p>}</div>}
        {state.staff.is_main_system_admin && <button className="button button-secondary" type="button" onClick={() => navigate('/staff/management')}>Open staff, department, settings, and audit management</button>}
        {logoutError && <p className="notice notice-error" role="alert">{logoutError}</p>}
        {state.actionMessage && <p className="notice" role="status">{state.actionMessage}</p>}
        {state.stats.overdue > 0 && <section className="sla-escalations"><h2>SLA escalations</h2>{state.complaints.filter(complaint => complaint.sla_status === 'overdue' || (complaint.sla_due_at && new Date(complaint.sla_due_at).getTime() < Date.now() && !['resolved', 'closed', 'rejected'].includes(complaint.status))).map(complaint => <p key={complaint.id}><strong>{complaint.reference_number || complaint.id}</strong> · {complaint.category} · Due {complaint.sla_due_at ? new Date(complaint.sla_due_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST' : 'not recorded'} · {complaint.status.replaceAll('_', ' ')}</p>)}</section>}
        <div className="queue-filters"><button type="button" className={onlyAssigned ? 'button button-primary' : 'button button-secondary'} aria-pressed={onlyAssigned} onClick={() => setOnlyAssigned(value => !value)}>{onlyAssigned ? 'Showing my assigned complaints' : 'Show only complaints assigned to me'}</button></div>
        <div className="work-queue" id={administratorOnly ? 'all-complaints' : undefined}>
          {visibleComplaints.length ? visibleComplaints.map(complaint => {
            const activeAssignment = complaint.assignments.find(assignment => !assignment.unassigned_at)
            const department = state.departments.find(item => item.id === complaint.department_id)
            const ward = state.wards.find(item => item.id === complaint.ward_id)
            return (
              <article className="work-card" key={complaint.id}>
                <div className="work-card-heading">
                  <div><p className="eyebrow">{complaint.category} · {department?.name || 'Unrouted'} · Ward {ward ? String(ward.ward_number).padStart(2, '0') : complaint.ward_id}</p><h2>{complaint.title}</h2></div>
                  <span className="status-pill">{complaint.status.replaceAll('_', ' ')}</span>
                </div>
                <p>{complaint.description}</p>
                <p className="field-hint">Reference {complaint.id} · Submitted {new Date(complaint.created_at).toLocaleString()}</p>
                {Number.isFinite(Number(complaint.latitude)) && Number.isFinite(Number(complaint.longitude)) &&
                  <p className="field-hint">Location: {Number(complaint.latitude).toFixed(6)}, {Number(complaint.longitude).toFixed(6)}</p>}
                {complaint.photo_path && (
                  <div className="work-photo">
                    {state.photoLinks?.[complaint.id]
                      ? <a href={state.photoLinks[complaint.id]} target="_blank" rel="noreferrer">Open private complaint photo</a>
                      : <button className="text-button" type="button" onClick={() => openComplaintPhoto(complaint.id)}>View authorized photo</button>}
                  </div>
                )}
                <p className="field-hint">Assigned to: {activeAssignment?.staff?.full_name_mr || activeAssignment?.staff?.full_name_en || 'Unassigned'}</p>
                {state.staff.canRoute && !complaint.department_id && (
                  <form className="work-action route-action" onSubmit={event => {
                    event.preventDefault()
                    const departmentId = new FormData(event.currentTarget).get('department')
                    if (departmentId) runAction(complaint.id, { action: 'route', department_id: departmentId, note: 'Manually routed by an authorized administrator.' })
                  }}>
                    <label className="field"><span>Manual department routing (review complaint details)</span><select name="department" required defaultValue=""><option value="" disabled>Select department</option>{state.departments.map(item => <option key={item.id} value={item.id}>{item.name_mr} · {item.name}</option>)}</select></label>
                    <button className="button button-secondary" disabled={state.busyId === complaint.id}>Route complaint</button>
                  </form>
                )}
                {state.staff.canUpdate && (
                  <form className="work-action" onSubmit={event => {
                    event.preventDefault()
                    const form = new FormData(event.currentTarget)
                    runAction(complaint.id, { action: 'status', status: form.get('status'), note: form.get('note') })
                  }}>
                    <label className="field"><span>Update status</span><select name="status" defaultValue={complaint.status === 'submitted' ? 'assigned' : complaint.status === 'assigned' ? 'accepted' : complaint.status === 'accepted' ? 'in_progress' : complaint.status === 'in_progress' ? 'resolved' : complaint.status}><option value="assigned">Assigned</option><option value="accepted">Accepted</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option><option value="closed">Closed</option><option value="rejected">Rejected</option></select></label>
                    <label className="field"><span>Status note (visible to the complaint owner)</span><input name="note" maxLength="2000" /></label>
                    <button className="button button-secondary" disabled={state.busyId === complaint.id}>Save status</button>
                  </form>
                )}
                {state.staff.canAssign && complaint.staffOptions?.length > 0 && (
                  <form className="work-action" onSubmit={event => {
                    event.preventDefault()
                    const assignee = new FormData(event.currentTarget).get('assignee')
                    if (assignee) runAction(complaint.id, { action: 'assign', assignee_id: assignee })
                  }}>
                    <label className="field"><span>Assign to authorized staff</span><select name="assignee" defaultValue=""><option value="" disabled>Select officer</option>{complaint.staffOptions.map(option => <option key={option.user_id} value={option.user_id}>{option.full_name_mr || option.full_name_en || option.staff_id || option.user_id}</option>)}</select></label>
                    <button className="button button-secondary" disabled={state.busyId === complaint.id}>Assign complaint</button>
                  </form>
                )}
                {state.staff.canEscalate && state.staff.managerId && (
                  <button className="button button-secondary" type="button" disabled={state.busyId === complaint.id} onClick={() => runAction(complaint.id, { action: 'escalate', assignee_id: state.staff.managerId, note: 'Escalated to the configured reporting officer.' })}>Escalate to reporting officer</button>
                )}
                {!!complaint.history.length && <details className="activity-history"><summary>Assignment and status history</summary><ol>{complaint.history.map((item, index) => <li key={`${item.created_at}-${index}`}><strong>{item.event_type}</strong> · {item.actor?.full_name_mr || item.actor?.full_name_en || 'Authorized staff'} · {new Date(item.created_at).toLocaleString()}{item.note && <p>{item.note}</p>}{item.previousAssignee && <span>From {item.previousAssignee.full_name_mr || item.previousAssignee.full_name_en}; </span>}{item.newAssignee && <span>to {item.newAssignee.full_name_mr || item.newAssignee.full_name_en}</span>}</li>)}</ol></details>}
              </article>
            )
          }) : <p className="field-hint">{onlyAssigned ? 'No complaints are assigned to this account.' : 'No complaints are currently visible to this account’s department, ward, and permissions.'}</p>}
        </div>
        <button className="button button-secondary" type="button" onClick={() => signOutAndNavigate(administratorOnly ? '/admin-login' : '/')}>Sign out</button>
      </section>
    </Layout>
  )
}

function emptyStaffProfile() {
  return {
    account_type: 'departmental', staff_id: '', full_name_mr: '', full_name_en: '', designation_mr: '', designation_en: '',
    designation_id: '', department_id: '', hierarchy_level: '', mobile_e164: '', official_contact_number: '',
    active: true, profile_verified: false, ward_ids: [], permissions: [], reports_to_user_id: '',
  }
}

function emptyDesignationProfile() {
  return { department_id: '', name_mr: '', name_en: '', hierarchy_level: '' }
}

function emptyDepartmentProfile() {
  return { code: '', name: '', name_mr: '' }
}

function emptySystemSetting() {
  return { key: '', description: '', value: '{\n  \n}' }
}

const STAFF_ROLE_LABELS = {
  administrator: 'Administrator (not Main System Administrator)',
  department_head: 'Department Head',
  supervising_officer: 'Supervising Officer',
  junior_section_officer: 'Junior / Section Officer',
  assigned_staff: 'Assigned Municipal Staff',
  nagarsevak: 'Nagarsevak',
  supervisor: 'Supervisor (legacy)',
  staff: 'Staff (legacy)',
}

function StaffManagement({ initialTab = null, initialHash = '' }) {
  const [managementSearchParams] = useSearchParams()
  const managementLocation = useLocation()
  const navigateManagement = useNavigate()
  const requestedSection = initialTab || managementSearchParams.get('section')
  const [state, setState] = useState({ status: 'loading', departments: [], designations: [], wards: [], staff: [], logs: [], settings: [], reportingOfficers: [] })
  const [profile, setProfile] = useState(emptyStaffProfile)
  const [designationProfile, setDesignationProfile] = useState(emptyDesignationProfile)
  const [departmentProfile, setDepartmentProfile] = useState(emptyDepartmentProfile)
  const [systemSetting, setSystemSetting] = useState(emptySystemSetting)
  const [editingId, setEditingId] = useState('')
  const [editingDesignationId, setEditingDesignationId] = useState('')
  const [editingDepartmentId, setEditingDepartmentId] = useState('')
  const [editingSystemSettingKey, setEditingSystemSettingKey] = useState('')
  const [initialPassword, setInitialPassword] = useState('')
  const [confirmInitialPassword, setConfirmInitialPassword] = useState('')
  const [passwordTarget, setPasswordTarget] = useState(null)
  const [adminPassword, setAdminPassword] = useState('')
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('')
  const [search, setSearch] = useState('')
  const [departmentFilter, setDepartmentFilter] = useState('')
  const [tab, setTab] = useState(() => ['settings', 'audit'].includes(requestedSection) ? requestedSection : 'directory')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const reportingRequestId = useRef(0)
  const [reportingLoading, setReportingLoading] = useState(false)
  const [reportingError, setReportingError] = useState('')
  const [departmentDesignations, setDepartmentDesignations] = useState([])
  const [designationOptionsLoading, setDesignationOptionsLoading] = useState(false)
  const [designationOptionsError, setDesignationOptionsError] = useState('')
  const designationOptionsRequestId = useRef(0)

  const fetchDirectory = useCallback(async () => {
    const directory = {
      departments: [],
      designations: [],
      wards: [],
      staff: [],
      logs: [],
      settings: [],
    }
    if (requestedSection === 'settings') {
      directory.settings = await getAdminSystemSettings()
    } else if (requestedSection === 'audit') {
      directory.logs = await getAdminAuditLogs()
    } else {
      const [departments, designations, wards, staff] = await Promise.all([
        getAdminDepartments(), getAdminDesignations(), getAdminWards(), getAdminStaff(),
      ])
      Object.assign(directory, { departments, designations, wards, staff })
    }
    const invalidList = Object.entries(directory).find(([, rows]) => !Array.isArray(rows))
    if (invalidList) {
      throw new Error(`The administrator API returned an invalid ${invalidList[0]} list.`)
    }
    return { status: 'loaded', ...directory, reportingOfficers: [] }
  }, [requestedSection])

  async function load() {
    try {
      const directory = await fetchDirectory()
      setState(current => ({ ...directory, reportingOfficers: current.reportingOfficers }))
    } catch (error) {
      setState(current => ({ ...current, status: 'error', message: error.message }))
    }
  }

  useEffect(() => {
    let active = true
    fetchDirectory()
      .then(data => { if (active) setState(data) })
      .catch(error => { if (active) setState(current => ({ ...current, status: 'error', message: error.message })) })
    return () => { active = false }
  }, [fetchDirectory])

  useEffect(() => {
    const nextTab = ['settings', 'audit'].includes(requestedSection) ? requestedSection : 'directory'
    setTab(nextTab)
  }, [requestedSection])

  useEffect(() => {
    if (state.status !== 'loaded') return
    const hash = (managementLocation.hash || (initialHash ? `#${initialHash}` : '')).slice(1)
    if (!hash) return
    const timeoutId = window.setTimeout(() => {
      document.getElementById(hash)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }, 80)
    return () => window.clearTimeout(timeoutId)
  }, [state.status, tab, managementLocation.hash, initialHash])

  function editStaff(row) {
    setEditingId(row.user_id)
    setProfile({
      staff_id: row.staff_id || '',
      full_name_mr: row.full_name_mr || '',
      full_name_en: row.full_name_en || '',
      designation_mr: row.designation_mr || '',
      designation_en: row.designation_en || '',
      designation_id: state.designations.some(item => item.id === row.designation_id && item.is_active)
        ? row.designation_id
        : '',
      department_id: row.department_id,
      hierarchy_level: row.hierarchy_level ?? '',
      mobile_e164: row.mobile_e164.replace(/^\+91/, ''),
      official_contact_number: row.official_contact_number.replace(/^\+91/, ''),
      account_type: row.role === 'nagarsevak' ? 'nagarsevak' : 'departmental',
      active: row.active,
      profile_verified: row.profile_verified,
      ward_ids: row.wards.map(ward => ward.id),
      permissions: row.role === 'nagarsevak'
        ? []
        : row.permissions.map(permission => ({ permission_code: permission.permission_code, ward_id: permission.ward_id })),
      reports_to_user_id: row.reports_to_user_id || '',
    })
    if (row.role === 'nagarsevak') {
      refreshDepartmentDesignations('')
    } else {
      refreshDepartmentDesignations(row.department_id)
      if (Number.isInteger(row.hierarchy_level) && row.hierarchy_level >= 2) {
        refreshReportingOfficers(row.department_id, row.hierarchy_level, row.user_id, row.reports_to_user_id || '')
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function editDesignation(designation) {
    setEditingDesignationId(designation.id)
    setDesignationProfile({
      department_id: designation.department_id,
      name_mr: designation.name_mr || '',
      name_en: designation.name_en || '',
      hierarchy_level: designation.hierarchy_level || '',
    })
  }

  function editDepartment(department) {
    setEditingDepartmentId(department.id)
    setDepartmentProfile({
      code: department.code,
      name: department.name,
      name_mr: department.name_mr || '',
    })
  }

  function cancelDepartmentEdit() {
    setEditingDepartmentId('')
    setDepartmentProfile(emptyDepartmentProfile())
  }

  async function submitDepartment(event) {
    event.preventDefault()
    if (!window.confirm(`${editingDepartmentId ? 'Save changes to' : 'Add'} this department?`)) return
    setBusy(true)
    setMessage('')
    try {
      const result = editingDepartmentId
        ? await updateAdminDepartment(editingDepartmentId, departmentProfile)
        : await createAdminDepartment(departmentProfile)
      setMessage(result.message)
      cancelDepartmentEdit()
      await load()
    } catch (error) {
      setMessage(error.message || 'Unable to save this department.')
    } finally {
      setBusy(false)
    }
  }

  function editSystemSetting(setting) {
    setEditingSystemSettingKey(setting.key)
    setSystemSetting({
      key: setting.key,
      description: setting.description || '',
      value: JSON.stringify(setting.value, null, 2),
    })
  }

  function cancelSystemSettingEdit() {
    setEditingSystemSettingKey('')
    setSystemSetting(emptySystemSetting())
  }

  async function submitSystemSetting(event) {
    event.preventDefault()
    let value
    try {
      value = JSON.parse(systemSetting.value)
    } catch {
      setMessage('Enter a valid JSON value for this setting.')
      return
    }
    if (!window.confirm(`${editingSystemSettingKey ? 'Save changes to' : 'Add'} this system setting?`)) return
    setBusy(true)
    setMessage('')
    try {
      const result = await saveAdminSystemSetting(systemSetting.key, {
        value,
        description: systemSetting.description,
      })
      setMessage(result.message)
      cancelSystemSettingEdit()
      await load()
    } catch (error) {
      setMessage(error.message || 'Unable to save this system setting.')
    } finally {
      setBusy(false)
    }
  }

  async function removeSystemSetting(setting) {
    if (!window.confirm(`Delete the "${setting.key}" system setting? This action is recorded in the audit log.`)) return
    setBusy(true)
    setMessage('')
    try {
      const result = await deleteAdminSystemSetting(setting.key)
      setMessage(result.message)
      if (editingSystemSettingKey === setting.key) cancelSystemSettingEdit()
      await load()
    } catch (error) {
      setMessage(error.message || 'Unable to delete this system setting.')
    } finally {
      setBusy(false)
    }
  }

  function cancelDesignationEdit() {
    setEditingDesignationId('')
    setDesignationProfile(emptyDesignationProfile())
  }

  async function submitDesignation(event) {
    event.preventDefault()
    if (!window.confirm(`${editingDesignationId ? 'Save changes to' : 'Add'} this department designation?`)) return
    setBusy(true)
    setMessage('')
    try {
      const result = editingDesignationId
        ? await updateStaffDesignation(editingDesignationId, designationProfile)
        : await createStaffDesignation(designationProfile)
      const savedDesignation = result.designation
      if (!savedDesignation?.id) {
        throw new Error('The server confirmed the request but did not return the saved designation record.')
      }

      const refreshed = await getAdminDesignations()
      if (!Array.isArray(refreshed)) {
        throw new Error('Supabase returned an invalid designation list after insertion.')
      }
      const confirmed = refreshed.find(item => item.id === savedDesignation.id)
      if (!confirmed) {
        throw new Error(`Designation ${savedDesignation.id} was saved but could not be found in the Supabase staff_designations list.`)
      }
      if (confirmed.department_id !== designationProfile.department_id) {
        throw new Error(`Designation ${savedDesignation.id} was saved under department ${confirmed.department_id}, not the selected department ${designationProfile.department_id}.`)
      }

      setState(current => ({
        ...current,
        status: 'loaded',
        designations: refreshed,
      }))
      setMessage(`${result.message} Confirmed in staff_designations.`)
      cancelDesignationEdit()
    } catch (error) {
      setMessage(error.message || 'Unable to save this designation.')
    } finally {
      setBusy(false)
    }
  }

  async function toggleDesignationActive(designation) {
    if (!window.confirm(`${designation.is_active ? 'Deactivate' : 'Activate'} this designation?`)) return
    setBusy(true)
    try {
      const result = await setStaffDesignationActive(designation.id, !designation.is_active)
      setMessage(result.message)
      await load()
    } catch (error) {
      setMessage(error.message || 'Unable to change designation status.')
    } finally {
      setBusy(false)
    }
  }

  function cancelEdit(keepMessage = false) {
    refreshDepartmentDesignations('')
    setEditingId('')
    setProfile(emptyStaffProfile())
    if (!keepMessage) setMessage('')
  }

  function toggleWard(wardId) {
    setProfile(current => {
      const wardIds = current.ward_ids.includes(wardId)
        ? current.ward_ids.filter(id => id !== wardId)
        : [...current.ward_ids, wardId]
      return {
        ...current,
        ward_ids: wardIds,
        permissions: current.permissions.filter(permission => wardIds.includes(permission.ward_id)),
      }
    })
  }

  function togglePermission(wardId, permissionCode) {
    setProfile(current => {
      const exists = current.permissions.some(item => item.ward_id === wardId && item.permission_code === permissionCode)
      return {
        ...current,
        permissions: exists
          ? current.permissions.filter(item => item.ward_id !== wardId || item.permission_code !== permissionCode)
          : [...current.permissions, { ward_id: wardId, permission_code: permissionCode }],
      }
    })
  }

  async function refreshDepartmentDesignations(departmentId) {
    const requestId = ++designationOptionsRequestId.current
    setDepartmentDesignations([])
    setDesignationOptionsError('')
    if (!departmentId) {
      setDesignationOptionsLoading(false)
      return
    }
    setDesignationOptionsLoading(true)
    try {
      const rows = await getAdminDesignationsForDepartment(departmentId)
      if (!Array.isArray(rows)) {
        throw new Error('The administrator API returned an invalid designation list.')
      }
      if (requestId === designationOptionsRequestId.current) {
        setDepartmentDesignations(rows)
        setDesignationOptionsLoading(false)
      }
    } catch (error) {
      if (requestId === designationOptionsRequestId.current) {
        setDesignationOptionsError(error.message || 'Unable to load this department’s active designations.')
        setDesignationOptionsLoading(false)
      }
    }
  }

  async function submitProfile(event) {
    event.preventDefault()
    if (!editingId && (initialPassword.length < 8 || initialPassword.length > 128 || initialPassword !== confirmInitialPassword)) {
      setMessage('Set matching staff passwords between 8 and 128 characters.')
      return
    }
    if (!isValidStaffMobile(profile.mobile_e164)) {
      setMessage('Enter exactly 10 digits after the fixed +91 prefix for the staff login mobile number.')
      return
    }
    if (profile.official_contact_number && !isValidStaffMobile(profile.official_contact_number)) {
      setMessage('Enter exactly 10 digits after the fixed +91 prefix for the official contact number.')
      return
    }
    if (!window.confirm(`${editingId ? 'Save changes to' : 'Create'} this staff account and its ward/permission assignments?`)) return
    setBusy(true)
    setMessage('')
    try {
      const result = editingId
        ? await updateStaffAccount(editingId, profile)
        : await createStaffAccount({ ...profile, password: initialPassword })
      const savedDepartmentId = profile.department_id
      const savedHierarchyLevel = Number(profile.hierarchy_level)
      setMessage(result.message || (profile.profile_verified ? 'Verified staff profile saved.' : 'Unverified staff profile saved pending administrator review.'))
      setInitialPassword('')
      setConfirmInitialPassword('')
      cancelEdit(true)
      await load()
      if (savedDepartmentId && Number.isInteger(savedHierarchyLevel) && savedHierarchyLevel >= 2) {
        await refreshReportingOfficers(savedDepartmentId, savedHierarchyLevel)
      }
    } catch (error) {
      setMessage(error.message || 'Unable to save this staff profile.')
    } finally {
      setBusy(false)
    }
  }

  async function toggleActive(row) {
    const active = !row.active
    if (!window.confirm(`${active ? 'Activate' : 'Deactivate'} this staff account?`)) return
    setBusy(true)
    try {
      await setStaffAccountActive(row.user_id, active)
      setMessage(`Staff account ${active ? 'activated' : 'deactivated'}.`)
      await load()
    } catch (error) {
      setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }

  async function resetPassword(row) {
    setPasswordTarget({ userId: row.user_id, mobile: row.mobile_e164 })
    setAdminPassword('')
    setConfirmAdminPassword('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function submitAdminPassword(event) {
    event.preventDefault()
    if (!passwordTarget || adminPassword.length < 8 || adminPassword.length > 128 || adminPassword !== confirmAdminPassword) {
      setMessage('Set matching staff passwords between 8 and 128 characters.')
      return
    }
    if (!window.confirm(`Set a new password for ${passwordTarget.mobile}? Share it with the staff member through a secure channel.`)) return
    setBusy(true)
    try {
      const result = await setAdminStaffPassword(passwordTarget.userId, adminPassword)
      setMessage(result.message)
      setPasswordTarget(null)
      setAdminPassword('')
      setConfirmAdminPassword('')
      await load()
    } catch (error) {
      setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }

  if (state.status === 'loading') return <Layout><LoadingPage text="Verifying administrator access…" /></Layout>
  if (state.status === 'error') return <Layout><section className="result-card"><p className="eyebrow">Administrator management</p><h1>Management data could not be loaded</h1><p className="notice notice-error" role="alert">{state.message}</p><button className="button button-secondary" type="button" onClick={load}>Retry</button></section></Layout>

  const query = search.trim().toLocaleLowerCase()
  const visibleStaff = state.staff.filter(row => {
    const matchesDepartment = !departmentFilter || row.department_id === departmentFilter
    const text = [row.staff_id, row.full_name_mr, row.full_name_en, row.designation_mr, row.designation_en].join(' ').toLocaleLowerCase()
    return matchesDepartment && (!query || text.includes(query))
  })
  const permissionNames = [
    ['complaints.read', 'Read complaints'],
    ['complaints.update', 'Update status'],
    ['complaints.assign', 'Assign complaints'],
    ['complaints.escalate', 'Escalate'],
  ]
  const isNagarsevakAccount = profile.account_type === 'nagarsevak'
  const staffHierarchyLevel = Number(profile.hierarchy_level)
  const validStaffHierarchyLevel = isNagarsevakAccount
    ? staffHierarchyLevel === 1
    : Number.isInteger(staffHierarchyLevel) &&
      staffHierarchyLevel >= 2 &&
      staffHierarchyLevel <= 2147483647
  const selectedMainAdministrator = state.staff.find(row =>
    row.is_main_system_admin === true &&
    row.role === 'administrator' &&
    row.active &&
    row.approved &&
    !row.force_password_change,
  )
  const eligibleReportingOfficers = state.reportingOfficers.filter(row =>
    row.user_id !== editingId &&
    row.active && row.approved && !row.force_password_change &&
    Number.isInteger(row.hierarchy_level) &&
    row.hierarchy_level < staffHierarchyLevel &&
    (row.role === 'nagarsevak' || row.department_id === profile.department_id)
  )

  async function refreshReportingOfficers(departmentId, hierarchyLevel, staffUserId = '', selectedOfficerId = '') {
    const requestId = ++reportingRequestId.current
    setState(current => ({ ...current, reportingOfficers: [] }))
    setReportingError('')
    if (!departmentId || !Number.isInteger(Number(hierarchyLevel)) || Number(hierarchyLevel) < 2) {
      setReportingLoading(false)
      return
    }
    setReportingLoading(true)
    try {
      const reportingOfficers = await getEligibleReportingOfficers(departmentId, hierarchyLevel, staffUserId)
      if (!Array.isArray(reportingOfficers)) {
        throw new Error('The administrator API returned an invalid reporting officer list.')
      }
      if (requestId !== reportingRequestId.current) return
      setState(current => ({ ...current, reportingOfficers }))
      setReportingLoading(false)
      if (selectedOfficerId && !reportingOfficers.some(row => row.user_id === selectedOfficerId)) {
        setProfile(current => current.reports_to_user_id === selectedOfficerId
          ? { ...current, reports_to_user_id: '' }
          : current)
      }
    } catch (error) {
      if (requestId === reportingRequestId.current) {
        setReportingError(error.message || 'Unable to load reporting officers for this department.')
        setReportingLoading(false)
      }
    }
  }

  function changeStaffDepartment(departmentId) {
    reportingRequestId.current += 1
    setReportingError('')
    setReportingLoading(false)
    refreshDepartmentDesignations(departmentId)
    if (departmentId && Number.isInteger(Number(profile.hierarchy_level)) && Number(profile.hierarchy_level) >= 2) {
      refreshReportingOfficers(departmentId, Number(profile.hierarchy_level), editingId)
    }
    setProfile(current => ({
      ...current,
      department_id: departmentId,
      designation_id: '',
      designation_mr: '',
      designation_en: '',
      reports_to_user_id: '',
    }))
    setState(current => ({ ...current, reportingOfficers: [] }))
  }

  function chooseDesignation(designationId) {
    const designation = departmentDesignations.find(item => item.id === designationId)
    setProfile(current => ({
      ...current,
      designation_id: designation?.id || '',
      designation_mr: designation?.name_mr || '',
      designation_en: designation?.name_en || '',
    }))
  }

  function changeStaffHierarchyLevel(value) {
    const level = value === '' ? '' : Number(value)
    setProfile(current => ({ ...current, hierarchy_level: level, reports_to_user_id: '' }))
    setState(current => ({ ...current, reportingOfficers: [] }))
    setReportingError('')
    if (profile.department_id && Number.isInteger(level) && level >= 2) {
      refreshReportingOfficers(profile.department_id, level, editingId)
    } else {
      reportingRequestId.current += 1
      setReportingLoading(false)
    }
  }

  function changeStaffAccountType(accountType) {
    const mainAdministrator = state.staff.find(row =>
      row.is_main_system_admin === true &&
      row.role === 'administrator' &&
      row.active &&
      row.approved &&
      !row.force_password_change,
    )
    reportingRequestId.current += 1
    setReportingError('')
    setReportingLoading(false)
    refreshDepartmentDesignations('')
    setState(current => ({ ...current, reportingOfficers: [] }))
    setProfile(current => ({
      ...current,
      account_type: accountType,
      department_id: '',
      designation_id: '',
      hierarchy_level: accountType === 'nagarsevak' ? 1 : '',
      designation_mr: accountType === 'nagarsevak' ? 'नगरसेवक' : '',
      designation_en: accountType === 'nagarsevak' ? 'Nagarsevak' : '',
      reports_to_user_id: accountType === 'nagarsevak' ? mainAdministrator?.user_id || '' : '',
      permissions: accountType === 'nagarsevak' ? [] : current.permissions,
    }))
  }

  function renderHierarchy(rows, parentId = null, depth = 0) {
    const children = rows.filter(row => parentId
      ? row.reports_to_user_id === parentId
      : !row.reports_to_user_id || !rows.some(candidate => candidate.user_id === row.reports_to_user_id))
    if (!children.length) return null
    return <ul className="hierarchy-list">{children.map(row => {
      const reportsTo = state.staff.find(candidate => candidate.user_id === row.reports_to_user_id)
      return <li key={row.user_id}><article className="directory-person" style={{ '--tree-depth': depth }}><div><strong>{row.full_name_mr || row.full_name_en || 'Name pending verification'}</strong>{row.full_name_mr && row.full_name_en && <span>{row.full_name_en}</span>}<small>{row.designation_mr || row.designation_en || 'Designation pending verification'}{row.staff_id ? ` · ${row.staff_id}` : ''}{reportsTo && ` · Reports to ${reportsTo.full_name_mr || reportsTo.full_name_en || reportsTo.staff_id}`}</small><small>Official contact: {row.official_contact_number || 'Not recorded'}</small></div><span className={row.active && row.approved ? 'staff-status status-active' : 'staff-status'}>{row.active && row.approved ? 'Active' : row.active ? 'Pending verification' : 'Inactive'}</span><div className="directory-actions"><button type="button" className="text-button" onClick={() => editStaff(row)}>Edit</button><button type="button" className="text-button" disabled={busy} onClick={() => toggleActive(row)}>{row.active ? 'Deactivate' : 'Activate'}</button><button type="button" className="text-button" disabled={busy || !row.active || !row.approved} onClick={() => resetPassword(row)}>Reset password</button></div></article>{renderHierarchy(rows, row.user_id, depth + 1)}</li>
    })}</ul>
  }

  return (
    <Layout>
      <section className="management-page">
        <header className="management-heading" id="staff-management"><div><p className="eyebrow">Restricted administrator access</p><h1>{initialHash === 'department-management' ? 'Department and Designation Management' : initialHash === 'ward-management' ? 'Ward Management' : initialHash === 'user-management' ? 'Citizen and User Management' : initialTab === 'audit' ? 'System Audit Logs' : initialTab === 'settings' ? 'System Configuration' : 'Staff Account and Hierarchy Management'}</h1><p>Only the Main System Administrator can manage accounts, reporting relationships, wards, and permissions.</p></div><button className="button button-secondary" type="button" onClick={() => navigateManagement('/admin-dashboard')}>Administrator dashboard</button></header>
        <div className="management-tabs" aria-label="Staff management sections"><button type="button" onClick={() => navigateManagement('/admin-dashboard/complaint-categories#complaint-category-management')}>Complaint categories</button><button type="button" aria-pressed={tab === 'directory'} onClick={() => navigateManagement('/admin-dashboard/staff#staff-management')}>Departments and staff</button><button type="button" aria-pressed={tab === 'settings'} onClick={() => navigateManagement('/admin-dashboard/settings#system-settings')}>System settings</button><button type="button" aria-pressed={tab === 'audit'} onClick={() => navigateManagement('/admin-dashboard/audit-logs#audit-logs')}>Audit log</button></div>
        {message && <p className="notice" role="status">{message}</p>}
        {tab === 'directory' ? <>
          <section className="form-card staff-editor" id="department-management">
            <h2>Departments</h2>
            <p className="field-hint">Add or update department records. Departments with staff or complaint data cannot be deleted.</p>
            <form className="management-form-grid" onSubmit={submitDepartment}>
              <label className="field"><span>Department code</span><input value={departmentProfile.code} onChange={event => setDepartmentProfile({ ...departmentProfile, code: event.target.value.toUpperCase() })} pattern="[A-Z0-9_]{2,32}" maxLength={32} required /></label>
              <label className="field"><span>Department name (English)</span><input value={departmentProfile.name} onChange={event => setDepartmentProfile({ ...departmentProfile, name: event.target.value })} minLength={2} maxLength={120} required /></label>
              <label className="field"><span>Department name (Marathi)</span><input value={departmentProfile.name_mr} onChange={event => setDepartmentProfile({ ...departmentProfile, name_mr: event.target.value })} maxLength={180} /></label>
              <div className="editor-actions"><button className="button button-primary" type="submit" disabled={busy || departmentProfile.code.length < 2 || departmentProfile.name.trim().length < 2}>{busy ? 'Saving…' : editingDepartmentId ? 'Save department' : 'Add department'}</button>{editingDepartmentId && <button className="button button-secondary" type="button" onClick={cancelDepartmentEdit}>Cancel</button>}</div>
            </form>
            <div className="designation-list">{state.departments.map(department => <article className="directory-person" key={department.id}><div><strong>{department.name_mr || department.name}</strong>{department.name_mr && <span>{department.name}</span>}<small>{department.code}</small></div><div className="directory-actions"><button type="button" className="text-button" disabled={busy} onClick={() => editDepartment(department)}>Edit</button></div></article>)}</div>
          </section>
          <section className="form-card staff-editor">
            <h2>Department designations</h2>
            <p className="field-hint">Maintain each department's bilingual designations. Designation hierarchy levels are optional; staff reporting rank is configured on each staff account.</p>
            <form className="management-form-grid" onSubmit={submitDesignation}>
              <label className="field"><span>Department</span><select required value={designationProfile.department_id} onChange={event => setDesignationProfile({ ...designationProfile, department_id: event.target.value })}><option value="">Select department</option>{state.departments.map(department => <option key={department.id} value={department.id}>{department.name_mr} · {department.name}</option>)}</select></label>
              <label className="field"><span>Designation (Marathi)</span><input required value={designationProfile.name_mr} onChange={event => setDesignationProfile({ ...designationProfile, name_mr: event.target.value })} maxLength={180} /></label>
              <label className="field"><span>Designation (English)</span><input required value={designationProfile.name_en} onChange={event => setDesignationProfile({ ...designationProfile, name_en: event.target.value })} maxLength={180} /></label>
              <label className="field"><span>Designation hierarchy level (optional)</span><input type="number" min="1" step="1" value={designationProfile.hierarchy_level} onChange={event => setDesignationProfile({ ...designationProfile, hierarchy_level: event.target.value })} /></label>
              <div className="editor-actions"><button className="button button-primary" type="submit" disabled={busy || !designationProfile.department_id || !designationProfile.name_mr.trim() || !designationProfile.name_en.trim() || (designationProfile.hierarchy_level !== '' && (!Number.isInteger(Number(designationProfile.hierarchy_level)) || Number(designationProfile.hierarchy_level) < 1))}>{busy ? 'Saving…' : editingDesignationId ? 'Save designation' : 'Add designation'}</button>{editingDesignationId && <button className="button button-secondary" type="button" onClick={cancelDesignationEdit}>Cancel</button>}</div>
            </form>
            <div className="designation-list">{state.designations.map(designation => {
              const department = state.departments.find(item => item.id === designation.department_id)
              const hierarchyConfigured = Number.isInteger(designation.hierarchy_level) && designation.hierarchy_level > 0
              return <article className="directory-person" key={designation.id}><div><strong>{designation.name_mr || designation.name_en}</strong>{designation.name_mr && designation.name_en && <span>{designation.name_en}</span>}<small>{department?.name || 'Department'}</small><small>{hierarchyConfigured ? `Legacy designation hierarchy level ${designation.hierarchy_level}` : 'No designation hierarchy level; configure rank on each staff account.'}</small></div><span className={designation.is_active ? 'staff-status status-active' : 'staff-status'}>{designation.is_active ? 'Active' : 'Inactive'}</span><div className="directory-actions"><button type="button" className="text-button" disabled={busy} onClick={() => editDesignation(designation)}>Edit</button><button type="button" className="text-button" disabled={busy} onClick={() => toggleDesignationActive(designation)}>{designation.is_active ? 'Deactivate' : 'Activate'}</button></div></article>
            })}</div>
          </section>
          {passwordTarget && <form className="form-card staff-editor" onSubmit={submitAdminPassword}>
            <h2>Set staff password</h2>
            <p className="field-hint">The password is salted and hashed for staff login, never stored in plaintext. No phone or email verification is sent.</p>
            <label className="field"><span>Staff mobile username</span><input value={passwordTarget.mobile} readOnly /></label>
            <label className="field"><span>New password (8–128 characters)</span><input type="password" autoComplete="new-password" value={adminPassword} onChange={event => setAdminPassword(event.target.value)} minLength="8" maxLength="128" required /></label>
            <label className="field"><span>Confirm new password</span><input type="password" autoComplete="new-password" value={confirmAdminPassword} onChange={event => setConfirmAdminPassword(event.target.value)} minLength="8" maxLength="128" required /></label>
            <div className="editor-actions"><button className="button button-primary" type="submit" disabled={busy || adminPassword.length < 8 || adminPassword !== confirmAdminPassword}>{busy ? 'Saving…' : 'Save password'}</button><button className="button button-secondary" type="button" onClick={() => setPasswordTarget(null)}>Cancel</button></div>
          </form>}
          <form className="form-card staff-editor" onSubmit={submitProfile}>
            <h2>{editingId ? 'Edit staff profile' : 'Create staff account'}</h2>
            <p className="field-hint">The mobile number is the username. An administrator sets the password; no phone or email verification is required. Staff passwords are salted and hashed, never stored in plaintext.</p>
            <div className="management-form-grid">
              <label className="field"><span>Staff ID</span><input value={profile.staff_id} onChange={event => setProfile({ ...profile, staff_id: event.target.value })} maxLength="80" /></label>
              {!editingId
                ? <label className="field"><span>Organizational position</span><select value={profile.account_type} onChange={event => changeStaffAccountType(event.target.value)}><option value="departmental">Departmental staff</option><option value="nagarsevak">Nagarsevak (organization-wide)</option></select></label>
                : <label className="field"><span>Organizational position</span><input readOnly value={isNagarsevakAccount ? 'Nagarsevak (organization-wide)' : 'Departmental staff'} /></label>}
              <label className="field"><span>Department</span><select required={!isNagarsevakAccount} disabled={isNagarsevakAccount} value={profile.department_id} onChange={event => changeStaffDepartment(event.target.value)}><option value="">{isNagarsevakAccount ? 'Not applicable to Nagarsevak' : 'Select department'}</option>{state.departments.map(department => <option key={department.id} value={department.id}>{department.name_mr} · {department.name}</option>)}</select></label>
              <label className="field"><span>Full name (Marathi)</span><input value={profile.full_name_mr} onChange={event => setProfile({ ...profile, full_name_mr: event.target.value })} /></label>
              <label className="field"><span>Full name (English)</span><input value={profile.full_name_en} onChange={event => setProfile({ ...profile, full_name_en: event.target.value })} /></label>
              <label className="field"><span>Designation</span><select required={!isNagarsevakAccount && (!editingId || Boolean(profile.designation_id))} disabled={isNagarsevakAccount || designationOptionsLoading || Boolean(designationOptionsError)} value={profile.designation_id} onChange={event => chooseDesignation(event.target.value)}><option value="">{isNagarsevakAccount ? 'Nagarsevak (organization-wide)' : designationOptionsLoading ? 'Loading designations…' : designationOptionsError ? 'Designations could not be loaded' : !profile.department_id ? 'Select department first' : departmentDesignations.length ? 'Select designation' : 'No designations configured for this department. Please add a designation first.'}</option>{departmentDesignations.map(designation => <option key={designation.id} value={designation.id}>{`${designation.name_mr || 'Marathi name unavailable'} – ${designation.name_en || 'English name unavailable'}`}</option>)}</select>{designationOptionsError && <small className="field-error" role="alert">{designationOptionsError}</small>}{!designationOptionsLoading && !designationOptionsError && profile.department_id && !departmentDesignations.length && !isNagarsevakAccount && <small className="field-hint">No designations configured for this department. Please add a designation first.</small>}</label>
              <label className="field"><span>Hierarchy Level (lower number = more senior)</span><input type="number" min={isNagarsevakAccount ? 1 : 2} max="2147483647" step="1" required value={profile.hierarchy_level} readOnly={isNagarsevakAccount} onChange={event => changeStaffHierarchyLevel(event.target.value)} /><small className="field-hint">{isNagarsevakAccount ? 'Nagarsevak is organization-wide and occupies rank 1 above departmental staff.' : 'Enter a positive staff-specific rank; departmental staff use rank 2 or higher so Nagarsevak remains above them.'}</small></label>
              <label className="field"><span>Staff login mobile</span><span className={`staff-phone-input${Boolean(profile.mobile_e164) && !isValidStaffMobile(profile.mobile_e164) ? ' is-invalid' : ''}`}><span className="staff-phone-prefix" aria-hidden="true">+91</span><input type="text" inputMode="numeric" placeholder="9876543210" pattern="[6-9][0-9]{9}" maxLength={13} required disabled={Boolean(editingId)} value={profile.mobile_e164} onChange={event => setProfile(current => ({ ...current, mobile_e164: staffMobileDigitsFromInput(event.target.value, current.mobile_e164) }))} aria-invalid={Boolean(profile.mobile_e164) && !isValidStaffMobile(profile.mobile_e164)} /></span>{Boolean(profile.mobile_e164) && !isValidStaffMobile(profile.mobile_e164) ? <small className="field-error" role="alert">Enter exactly 10 digits after +91.</small> : <small className="field-hint">Enter exactly 10 digits after the fixed +91 prefix.</small>}</label>
              {!editingId && <>
                <label className="field"><span>Password (8–128 characters)</span><input type="password" autoComplete="new-password" minLength="8" maxLength="128" required value={initialPassword} onChange={event => setInitialPassword(event.target.value)} /></label>
                <label className="field"><span>Confirm password</span><input type="password" autoComplete="new-password" minLength="8" maxLength="128" required value={confirmInitialPassword} onChange={event => setConfirmInitialPassword(event.target.value)} /></label>
              </>}
              <label className="field"><span>Official contact number</span><span className={`staff-phone-input${Boolean(profile.official_contact_number) && !isValidStaffMobile(profile.official_contact_number) ? ' is-invalid' : ''}`}><span className="staff-phone-prefix" aria-hidden="true">+91</span><input type="text" inputMode="numeric" placeholder="9876543210" pattern="[6-9][0-9]{9}" maxLength={13} value={profile.official_contact_number} onChange={event => setProfile(current => ({ ...current, official_contact_number: staffMobileDigitsFromInput(event.target.value, current.official_contact_number) }))} aria-invalid={Boolean(profile.official_contact_number) && !isValidStaffMobile(profile.official_contact_number)} /></span>{Boolean(profile.official_contact_number) && !isValidStaffMobile(profile.official_contact_number) ? <small className="field-error" role="alert">Enter exactly 10 digits after +91.</small> : <small className="field-hint">Optional; enter exactly 10 digits after +91. This number is not shown to citizens.</small>}</label>
              <label className="field"><span>Reporting officer</span><select required={!editingId || isNagarsevakAccount} value={isNagarsevakAccount ? selectedMainAdministrator?.user_id || '' : profile.reports_to_user_id} disabled={isNagarsevakAccount || !profile.department_id || !validStaffHierarchyLevel || reportingLoading || Boolean(reportingError)} onChange={event => setProfile({ ...profile, reports_to_user_id: event.target.value })}><option value="">{isNagarsevakAccount ? selectedMainAdministrator ? 'Main System Administrator' : 'Main System Administrator profile unavailable' : reportingLoading ? 'Loading eligible reporting officers…' : reportingError ? 'Reporting officers could not be loaded' : !validStaffHierarchyLevel ? 'Enter hierarchy level first' : eligibleReportingOfficers.length ? 'Select reporting officer' : "No eligible reporting officer found. Create the senior officer's staff account first."}</option>{isNagarsevakAccount ? selectedMainAdministrator && <option value={selectedMainAdministrator.user_id}>{`${selectedMainAdministrator.full_name_en || selectedMainAdministrator.full_name_mr || selectedMainAdministrator.staff_id} – ${selectedMainAdministrator.designation_en || selectedMainAdministrator.designation_mr || 'Main System Administrator'} – Main System Administrator`}</option> : eligibleReportingOfficers.map(row => <option key={row.user_id} value={row.user_id}>{`${row.full_name_en || row.full_name_mr || row.staff_id} – ${row.designation?.name_en || row.designation_en || (row.role === 'nagarsevak' ? 'Nagarsevak' : 'Designation unavailable')} – ${row.role === 'nagarsevak' ? 'Organization-wide' : row.department?.name || row.department?.name_mr || 'Department unavailable'}`}</option>)}</select>{isNagarsevakAccount && !selectedMainAdministrator && <small className="field-error" role="alert">The active Main System Administrator profile could not be loaded.</small>}{reportingError && <small className="field-error" role="alert">{reportingError}</small>}{!isNagarsevakAccount && profile.department_id && validStaffHierarchyLevel && !reportingLoading && !reportingError && !eligibleReportingOfficers.length && <small className="field-error" role="alert">No eligible reporting officer found. Create the senior officer's staff account first.</small>}</label>
            </div>
            <fieldset className="management-fieldset" id="ward-management"><legend>Authorized wards</legend><div className="ward-checkboxes">{state.wards.map(ward => <label key={ward.id}><input type="checkbox" checked={profile.ward_ids.includes(ward.id)} disabled={!ward.is_active && !profile.ward_ids.includes(ward.id)} onChange={() => toggleWard(ward.id)} /> Ward {String(ward.ward_number).padStart(2, '0')} · {ward.ward_name}{!ward.is_active && ' (inactive)'}</label>)}</div></fieldset>
            <fieldset className="management-fieldset"><legend>Permissions by assigned ward</legend>{isNagarsevakAccount
              ? <p className="field-hint">Nagarsevak access is read-only across the selected active wards. Complaint update, assignment, and escalation permissions cannot be granted here.</p>
              : profile.ward_ids.map(wardId => {
                const ward = state.wards.find(item => item.id === wardId)
                return <div className="permission-ward" key={wardId}><strong>Ward {String(ward?.ward_number || '').padStart(2, '0')}</strong><div className="permission-checkboxes">{permissionNames.map(([code, label]) => <label key={code}><input type="checkbox" checked={profile.permissions.some(item => item.ward_id === wardId && item.permission_code === code)} onChange={() => togglePermission(wardId, code)} />{label}</label>)}</div></div>
              })}{!isNagarsevakAccount && !profile.ward_ids.length && <p className="field-hint">Choose wards before granting complaint permissions.</p>}</fieldset>
            <label className="verification-check"><input type="checkbox" checked={profile.profile_verified} onChange={event => setProfile({ ...profile, profile_verified: event.target.checked })} /><span>Names, staff ID, designation, and reporting details have been verified against the official directory. Unverified profiles remain unapproved.</span></label>
            <label className="verification-check"><input type="checkbox" checked={profile.active} onChange={event => setProfile({ ...profile, active: event.target.checked })} /><span>Account active</span></label>
            <div className="editor-actions"><button className="button button-primary" type="submit" disabled={busy || !isValidStaffMobile(profile.mobile_e164) || Boolean(profile.official_contact_number && !isValidStaffMobile(profile.official_contact_number)) || !validStaffHierarchyLevel || (isNagarsevakAccount ? !selectedMainAdministrator || !profile.ward_ids.length : !profile.department_id || !profile.designation_id)}>{busy ? 'Saving…' : editingId ? 'Save staff changes' : 'Create staff account'}</button>{editingId && <button className="button button-secondary" type="button" onClick={cancelEdit}>Cancel</button>}</div>
          </form>
          <div className="directory-controls" id="user-management">
            <label className="field"><span>Search staff by name, ID, or designation</span><div className="search-field"><Search size={18} /><input value={search} onChange={event => setSearch(event.target.value)} /></div></label>
            <label className="field"><span>Filter department</span><select value={departmentFilter} onChange={event => setDepartmentFilter(event.target.value)}><option value="">All departments</option>{state.departments.map(department => <option key={department.id} value={department.id}>{department.name_mr} · {department.name}</option>)}</select></label>
          </div>
          <div className="department-directory">{state.departments.filter(department => !departmentFilter || department.id === departmentFilter).map(department => {
            const rows = visibleStaff.filter(row => row.department_id === department.id)
            return <section className="department-card" key={department.id}><h2>{department.name_mr}</h2><p>{department.name}</p>{rows.length ? renderHierarchy(rows) : <p className="field-hint">No directory entries match this filter. Add staff only from a verified official source.</p>}</section>
          })}{!departmentFilter && state.staff.filter(row => row.is_main_system_admin).map(row => <section className="department-card" key={row.user_id}><h2>Global Main System Administrator</h2><article className="directory-person"><div><strong>{row.full_name_mr || row.full_name_en || 'Name not recorded'}</strong><small>{row.designation_mr || row.designation_en || 'Developer / Main System Administrator'}</small><small>No department · All wards</small><small>Login mobile: {row.mobile_e164}</small></div><span className={row.active && row.approved ? 'staff-status status-active' : 'staff-status'}>{row.active && row.approved ? 'Active' : 'Inactive'}</span></article></section>)}{!departmentFilter && state.staff.filter(row => row.role === 'nagarsevak').map(row => {
            const reportsTo = state.staff.find(candidate => candidate.user_id === row.reports_to_user_id)
            return <section className="department-card" key={row.user_id}><h2>Organization-wide Nagarsevak</h2><article className="directory-person"><div><strong>{row.full_name_mr || row.full_name_en || 'Name pending verification'}</strong>{row.full_name_mr && row.full_name_en && <span>{row.full_name_en}</span>}<small>{row.designation_mr || row.designation_en || 'Nagarsevak'} · No department</small><small>Reports to {reportsTo?.full_name_mr || reportsTo?.full_name_en || reportsTo?.staff_id || 'Main System Administrator not configured'}</small><small>Authorized wards: {row.wards.map(ward => `Ward ${String(ward.ward_number).padStart(2, '0')}`).join(', ') || 'None'}</small></div><span className={row.active && row.approved ? 'staff-status status-active' : 'staff-status'}>{row.active && row.approved ? 'Active' : row.active ? 'Pending verification' : 'Inactive'}</span><div className="directory-actions"><button type="button" className="text-button" onClick={() => editStaff(row)}>Edit</button><button type="button" className="text-button" disabled={busy} onClick={() => toggleActive(row)}>{row.active ? 'Deactivate' : 'Activate'}</button><button type="button" className="text-button" disabled={busy || !row.active || !row.approved} onClick={() => resetPassword(row)}>Reset password</button></div></article></section>
          })}</div>
        </> : tab === 'settings' ? <>
          <form className="form-card staff-editor" id="system-settings" onSubmit={submitSystemSetting}>
            <h2>{editingSystemSettingKey ? 'Edit system setting' : 'Add system setting'}</h2>
            <p className="field-hint">Settings are JSON values visible to administrators. Never store passwords, API keys, or other secrets here.</p>
            <div className="management-form-grid">
              <label className="field"><span>Setting key</span><input value={systemSetting.key} onChange={event => setSystemSetting({ ...systemSetting, key: event.target.value })} pattern="[a-z][a-z0-9_.-]{0,99}" maxLength={100} disabled={Boolean(editingSystemSettingKey)} required /></label>
              <label className="field"><span>Description</span><input value={systemSetting.description} onChange={event => setSystemSetting({ ...systemSetting, description: event.target.value })} maxLength={500} /></label>
              <label className="field"><span>JSON value</span><textarea value={systemSetting.value} onChange={event => setSystemSetting({ ...systemSetting, value: event.target.value })} maxLength={65536} required spellCheck="false" /></label>
            </div>
            <div className="editor-actions"><button className="button button-primary" type="submit" disabled={busy || !systemSetting.key || !systemSetting.value.trim()}>{busy ? 'Saving…' : editingSystemSettingKey ? 'Save setting' : 'Add setting'}</button>{editingSystemSettingKey && <button className="button button-secondary" type="button" onClick={cancelSystemSettingEdit}>Cancel</button>}</div>
          </form>
          <section className="audit-list"><h2>Configured settings</h2>{state.settings.length ? state.settings.map(setting => <article key={setting.key}><strong>{setting.key}</strong><span>{setting.description || 'No description'}</span><time>Updated {new Date(setting.updated_at).toLocaleString()}</time><pre>{JSON.stringify(setting.value, null, 2)}</pre><div className="directory-actions"><button type="button" className="text-button" disabled={busy} onClick={() => editSystemSetting(setting)}>Edit</button><button type="button" className="text-button" disabled={busy} onClick={() => removeSystemSetting(setting)}>Delete</button></div></article>) : <p>No system settings configured.</p>}</section>
        </> : <section className="audit-list" id="audit-logs"><h2>Recent administrative changes</h2>{state.logs.length ? state.logs.map(log => <article key={log.id}><strong>{log.action}</strong><span>{log.target_type} {log.target_id || ''}</span><time>{new Date(log.created_at).toLocaleString()}</time><pre>{JSON.stringify(log.details, null, 2)}</pre></article>) : <p>No audit events recorded.</p>}</section>}
      </section>
    </Layout>
  )
}

function ComplaintCategoryManagement() {
  const [catalog, setCatalog] = useState({ departments: [], categories: [], subcategories: [] })
  const [categoryForm, setCategoryForm] = useState({ id: '', department_id: '', name: '', name_mr: '' })
  const [subcategoryForm, setSubcategoryForm] = useState({ id: '', category_id: '', name: '', name_mr: '' })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const fetchCatalog = useCallback(async () => {
    const data = await getAdminComplaintCatalog()
    if (!Array.isArray(data.departments) || !Array.isArray(data.categories) || !Array.isArray(data.subcategories)) {
      throw new Error('The administrator API returned an invalid complaint catalog.')
    }
    return data
  }, [])

  useEffect(() => {
    let active = true
    async function loadCatalog() {
      try {
        const data = await fetchCatalog()
        if (active) setCatalog(data)
      } catch (loadError) {
        if (active) setError(loadError.message || 'Unable to load complaint categories.')
      } finally {
        if (active) setLoading(false)
      }
    }
    loadCatalog()
    return () => { active = false }
  }, [fetchCatalog])

  async function refreshCatalog() {
    setCatalog(await fetchCatalog())
  }

  async function saveCategory(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const values = {
        entity: 'category',
        action: categoryForm.id ? 'update' : 'create',
        department_id: categoryForm.department_id,
        name: categoryForm.name,
        name_mr: categoryForm.name_mr,
      }
      if (categoryForm.id) {
        await updateComplaintCatalogRecord('category', categoryForm.id, values)
      } else {
        await createComplaintCatalogRecord(values)
      }
      setMessage(categoryForm.id ? 'Category updated.' : 'Category added.')
      setCategoryForm({ id: '', department_id: '', name: '', name_mr: '' })
      await refreshCatalog()
    } catch (saveError) {
      setError(saveError.message || 'Unable to save the category.')
    } finally {
      setBusy(false)
    }
  }

  async function saveSubcategory(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const values = {
        entity: 'subcategory',
        action: subcategoryForm.id ? 'update' : 'create',
        category_id: subcategoryForm.category_id,
        name: subcategoryForm.name,
        name_mr: subcategoryForm.name_mr,
      }
      if (subcategoryForm.id) {
        await updateComplaintCatalogRecord('subcategory', subcategoryForm.id, values)
      } else {
        await createComplaintCatalogRecord(values)
      }
      setMessage(subcategoryForm.id ? 'Subcategory updated.' : 'Subcategory added.')
      setSubcategoryForm({ id: '', category_id: '', name: '', name_mr: '' })
      await refreshCatalog()
    } catch (saveError) {
      setError(saveError.message || 'Unable to save the subcategory.')
    } finally {
      setBusy(false)
    }
  }

  async function changeActive(entity, row) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await updateComplaintCatalogRecord(entity, row.id, {
        entity,
        action: 'set_active',
        is_active: !row.is_active,
      })
      setMessage(`${entity === 'category' ? 'Category' : 'Subcategory'} ${row.is_active ? 'deactivated' : 'activated'}.`)
      await refreshCatalog()
    } catch (saveError) {
      setError(saveError.message || 'Unable to update the complaint catalog.')
    } finally {
      setBusy(false)
    }
  }

  const subcategoriesByCategory = new Map()
  for (const subcategory of catalog.subcategories) {
    const rows = subcategoriesByCategory.get(subcategory.category_id) || []
    rows.push(subcategory)
    subcategoriesByCategory.set(subcategory.category_id, rows)
  }

  return (
    <section className="management-page">
      <header className="management-heading" id="complaint-category-management">
        <div><p className="eyebrow">Restricted administrator access</p><h1>Complaint Category Management</h1><p>Categories route complaints to the department configured here. Categories and subcategories already used by complaints can be deactivated, not deleted.</p></div>
        <Link className="button button-secondary" to="/admin-dashboard">Administrator dashboard</Link>
      </header>
      {message && <p className="notice" role="status">{message}</p>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div className="management-form-grid">
        <form className="form-card staff-editor" onSubmit={saveCategory}>
          <h2>{categoryForm.id ? 'Edit category' : 'Add category'}</h2>
          <label className="field"><span>Responsible department</span><select value={categoryForm.department_id} onChange={event => setCategoryForm(current => ({ ...current, department_id: event.target.value }))} disabled={Boolean(categoryForm.id)} required><option value="">Select department</option>{catalog.departments.map(department => <option key={department.id} value={department.id}>{department.name_mr ? `${department.name_mr} · ${department.name}` : department.name}</option>)}</select>{categoryForm.id && <small className="field-hint">The department assignment is fixed after category creation.</small>}</label>
          <label className="field"><span>Category name (English)</span><input value={categoryForm.name} onChange={event => setCategoryForm(current => ({ ...current, name: event.target.value }))} minLength={2} maxLength={120} required /></label>
          <label className="field"><span>Category name (Marathi, optional)</span><input value={categoryForm.name_mr} onChange={event => setCategoryForm(current => ({ ...current, name_mr: event.target.value }))} maxLength={180} /></label>
          <div className="editor-actions"><button className="button button-primary" type="submit" disabled={busy || !catalog.departments.length || !categoryForm.department_id || categoryForm.name.trim().length < 2}>{busy ? 'Saving…' : categoryForm.id ? 'Save category' : 'Add category'}</button>{categoryForm.id && <button className="button button-secondary" type="button" onClick={() => setCategoryForm({ id: '', department_id: '', name: '', name_mr: '' })}>Cancel</button>}</div>
        </form>
        <form className="form-card staff-editor" onSubmit={saveSubcategory}>
          <h2>{subcategoryForm.id ? 'Edit subcategory' : 'Add subcategory'}</h2>
          <label className="field"><span>Parent category</span><select value={subcategoryForm.category_id} onChange={event => setSubcategoryForm(current => ({ ...current, category_id: event.target.value }))} disabled={Boolean(subcategoryForm.id)} required><option value="">Select category</option>{catalog.categories.filter(category => category.is_active).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select>{subcategoryForm.id && <small className="field-hint">The parent category is fixed after creation.</small>}</label>
          <label className="field"><span>Subcategory name (English)</span><input value={subcategoryForm.name} onChange={event => setSubcategoryForm(current => ({ ...current, name: event.target.value }))} minLength={2} maxLength={160} required /></label>
          <label className="field"><span>Subcategory name (Marathi, optional)</span><input value={subcategoryForm.name_mr} onChange={event => setSubcategoryForm(current => ({ ...current, name_mr: event.target.value }))} maxLength={180} /></label>
          <div className="editor-actions"><button className="button button-primary" type="submit" disabled={busy || !subcategoryForm.category_id || subcategoryForm.name.trim().length < 2}>{busy ? 'Saving…' : subcategoryForm.id ? 'Save subcategory' : 'Add subcategory'}</button>{subcategoryForm.id && <button className="button button-secondary" type="button" onClick={() => setSubcategoryForm({ id: '', category_id: '', name: '', name_mr: '' })}>Cancel</button>}</div>
        </form>
      </div>
      <section className="department-directory">
        <h2>Configured categories</h2>
        {loading ? <p className="field-hint">Loading complaint categories…</p> : catalog.categories.length ? catalog.categories.map(category => {
          const department = catalog.departments.find(row => row.id === category.department_id)
          const subcategories = subcategoriesByCategory.get(category.id) || []
          return <section className="department-card" key={category.id}>
            <article className="directory-person">
              <div><strong>{category.name_mr ? `${category.name_mr} · ${category.name}` : category.name}</strong><small>Responsible department: {department?.name_mr || department?.name || 'Department unavailable'}</small></div>
              <span className={category.is_active ? 'staff-status status-active' : 'staff-status'}>{category.is_active ? 'Active' : 'Inactive'}</span>
              <div className="directory-actions"><button type="button" className="text-button" disabled={busy} onClick={() => setCategoryForm({ id: category.id, department_id: category.department_id, name: category.name, name_mr: category.name_mr || '' })}>Edit</button><button type="button" className="text-button" disabled={busy} onClick={() => changeActive('category', category)}>{category.is_active ? 'Deactivate' : 'Activate'}</button></div>
            </article>
            <div className="designation-list">{subcategories.map(subcategory => <article className="directory-person" key={subcategory.id}>
              <div><strong>{subcategory.name_mr ? `${subcategory.name_mr} · ${subcategory.name}` : subcategory.name}</strong></div>
              <span className={subcategory.is_active ? 'staff-status status-active' : 'staff-status'}>{subcategory.is_active ? 'Active' : 'Inactive'}</span>
              <div className="directory-actions"><button type="button" className="text-button" disabled={busy} onClick={() => setSubcategoryForm({ id: subcategory.id, category_id: category.id, name: subcategory.name, name_mr: subcategory.name_mr || '' })}>Edit</button><button type="button" className="text-button" disabled={busy} onClick={() => changeActive('subcategory', subcategory)}>{subcategory.is_active ? 'Deactivate' : 'Activate'}</button></div>
            </article>)}</div>
          </section>
        }) : <p className="field-hint">No complaint categories are configured.</p>}
      </section>
    </section>
  )
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/register" element={<Auth register />} />
      <Route path="/login" element={<Auth />} />
      <Route path="/staff-login" element={<StaffAuth />} />
      <Route path="/admin-login" element={<AdminLogin />} />
      <Route path="/admin-register" element={<AdminSetup />} />
      <Route path="/admin-setup" element={<Navigate to="/admin-register" replace />} />
      <Route path="/staff/dashboard" element={<StaffDashboard />} />
      <Route path="/admin-dashboard" element={<RequireMainAdministrator><AdminRouteLayout /></RequireMainAdministrator>}>
        <Route index element={<StaffDashboard administratorOnly section="overview" />} />
        <Route path="complaints" element={<StaffDashboard administratorOnly section="complaints" />} />
        <Route path="reports" element={<StaffDashboard administratorOnly section="reports" />} />
        <Route path="complaint-categories" element={<ComplaintCategoryManagement />} />
        <Route path="staff" element={<StaffManagement initialTab="directory" initialHash="staff-management" />} />
        <Route path="departments" element={<StaffManagement initialTab="directory" initialHash="department-management" />} />
        <Route path="wards" element={<StaffManagement initialTab="directory" initialHash="ward-management" />} />
        <Route path="users" element={<StaffManagement initialTab="directory" initialHash="user-management" />} />
        <Route path="audit-logs" element={<StaffManagement initialTab="audit" initialHash="audit-logs" />} />
        <Route path="settings" element={<StaffManagement initialTab="settings" initialHash="system-settings" />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route path="/nagarsevak/dashboard" element={<NagarsevakDashboard />} />
      <Route path="/staff/management" element={<RequireMainAdministrator><StaffManagement /></RequireMainAdministrator>} />
      <Route path="/complaints/new" element={<RequireCitizen><ComplaintForm /></RequireCitizen>} />
      <Route path="/complaints/:id" element={<RequireCitizen><ComplaintDetails /></RequireCitizen>} />
      <Route path="/report" element={<Navigate to="/complaints/new" replace />} />
      <Route path="/track" element={<RequireCitizen><TrackComplaint /></RequireCitizen>} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

export default function App() {
  return <BrowserRouter><AppRoutes /></BrowserRouter>
}
