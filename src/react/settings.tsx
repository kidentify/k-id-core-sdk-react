import { useEffect, useRef, useState } from 'react'

import {
  format,
  type KidErrorCode,
  type Permission,
  type PermissionName,
  type SettingsChallengeState,
} from '@kid/core-sdk-js'
import {
  useKidPermissionSettings,
  useKidStrings,
  useSettingsController,
  useSettingsState,
} from '@kid/core-sdk-js/react'
import { ChallengeEmailForm, KidParentCode, OrDivider } from './components'
import { useEl } from './styles'

/** Whether the ask on screen is a grownup ask rather than a Verify age row's own age check: by its kind, or before the
 * kind is known, by its permissions, which a grownup ask only has guardian-managed. */
function isGrownupAsk(challenge: SettingsChallengeState, permissions: Permission[]): boolean {
  if (challenge.challengeKind) return challenge.challengeKind === 'parentalConsent'
  return (
    challenge.permissions.length > 0 &&
    challenge.permissions.every((name) => permissions.some((p) => p.name === name && p.managedBy === 'GUARDIAN'))
  )
}

function usePermissionName(name: string): string {
  return useKidStrings().permissions[name]?.name ?? name
}

type VerifyAgeStep = 'verify' | 'email' | 'sending'

// Where a Verify age row goes once its own request returns. A failure puts it back to its button with the error, so the
// player starts over; without an email, invalid_request is the age check asking for the player's email instead.
function verifyAgeStep(
  res: { ok: boolean; error?: { code: KidErrorCode } },
  sentEmail: boolean,
): { step: VerifyAgeStep; failed?: KidErrorCode } {
  if (res.ok) return { step: 'verify' }
  const code = res.error?.code ?? 'unavailable'
  if (!sentEmail && code === 'invalid_request') return { step: 'email' }
  return { step: 'verify', failed: code }
}

function PlayerRow({ permission }: { permission: Permission }) {
  const t = useKidStrings().settings
  const el = useEl()
  const { change } = useKidPermissionSettings()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const name = format(t.enabledLabel, { permission: usePermissionName(permission.name) })

  // The checkbox stays bound to permission.enabled, so a failed change leaves the prior state in place.
  async function toggle(enabled: boolean) {
    setBusy(true)
    setFailed(false)
    try {
      const res = await change(permission.name, enabled)
      if (!res.ok) setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div {...el('row')}>
      <span {...el('label')}>{name}</span>
      <span {...el('controlColumn')}>
        <label {...el('muted')}>
          <input
            type="checkbox"
            aria-label={name}
            checked={permission.enabled}
            disabled={busy}
            onChange={(e) => void toggle(e.target.checked)}
          />{' '}
          {permission.enabled ? t.on : t.off}
        </label>
        {failed ? (
          <span role="alert" {...el('danger')}>
            {t.error}
          </span>
        ) : null}
      </span>
    </div>
  )
}

function VerifyAgeRow({ permission, disabled }: { permission: Permission; disabled: boolean }) {
  const strings = useKidStrings()
  const t = strings.settings
  const el = useEl()
  const { upgrade, challenge } = useKidPermissionSettings()
  const [step, setStep] = useState<VerifyAgeStep>('verify')
  const [failedCode, setFailedCode] = useState<KidErrorCode | undefined>()
  const email = useRef('')
  const name = format(t.enabledLabel, { permission: usePermissionName(permission.name) })
  const mine = challenge.challengeKind === 'ageAssurance' && challenge.permissions.includes(permission.name)
  const checkFailed = mine && challenge.status === 'fail' && !failedCode

  async function request(playerEmail?: string) {
    setStep('sending')
    setFailedCode(undefined)
    const res = await upgrade([permission.name], playerEmail)
    const next = verifyAgeStep(res, playerEmail !== undefined)
    setStep(next.step)
    setFailedCode(next.failed)
    return res
  }

  if (step === 'sending')
    return (
      <div {...el('row')}>
        <span {...el('label')}>{name}</span>
        <span {...el('muted')}>{strings.verifyAge.submitting}</span>
      </div>
    )
  if (mine && challenge.status === 'pending')
    return (
      <div {...el('row')}>
        <span {...el('label')}>{name}</span>
        <span {...el('muted')}>{t.verifying}</span>
      </div>
    )
  if (step === 'email')
    return (
      <ChallengeEmailForm
        strings={strings.verifyAge}
        id={`kid-settings-verify-${permission.name}`}
        name="verifyAge"
        setEmail={(value) => (email.current = value)}
        submit={() => request(email.current)}
      />
    )
  return (
    <div {...el('row')}>
      <span {...el('label')}>{name}</span>
      <span {...el('controlColumn')}>
        <button
          {...el('pill', 'pillAsk')}
          type="button"
          aria-label={`${strings.verifyAge.title} ${name}`}
          disabled={disabled}
          onClick={() => void request()}
        >
          {strings.verifyAge.title}
        </button>
        {failedCode ? (
          <span role="alert" {...el('danger')}>
            {failedCode === 'invalid_request' ? strings.verifyAge.invalidEmail : strings.verifyAge.error}
          </span>
        ) : checkFailed ? (
          <span role="alert" {...el('danger')}>
            {t.ageCheckFailed}
          </span>
        ) : null}
      </span>
    </div>
  )
}

function GuardianRow({
  permission,
  added,
  disabled,
  onToggle,
}: {
  permission: Permission
  added: boolean
  disabled: boolean
  onToggle: () => void
}) {
  const t = useKidStrings().settings
  const el = useEl()
  const name = format(t.enabledLabel, { permission: usePermissionName(permission.name) })
  return (
    <div {...el('row')}>
      <span {...el('label')}>{name}</span>
      {permission.enabled ? (
        <span {...el('muted')}>{t.granted}</span>
      ) : (
        <button
          {...el('pill', added ? 'pillAdded' : 'pillAsk')}
          type="button"
          aria-label={`${added ? t.added : t.ask} ${name}`}
          disabled={disabled}
          onClick={onToggle}
        >
          {added ? t.added : t.ask}
        </button>
      )}
    </div>
  )
}

/** Tier 2: the composable permission list. Player-managed permissions get an on/off control; guardian-managed
 * are staged with a tap and asked for in one request; prohibited are hidden. Place it inside <KidSettingsProvider>. */
export function KidPermissionSettings() {
  const strings = useKidStrings()
  const t = strings.settings
  const el = useEl()
  const { permissions, isLoaded, error, hasApproverEmail, upgrade, challenge } = useKidPermissionSettings()
  const refreshParentCode = useSettingsController().refreshParentCode
  const [staged, setStaged] = useState<PermissionName[]>([])
  const [approverEmail, setApproverEmail] = useState('')
  const codeEmail = useRef('')
  // Once the ask is emailed, from here or anywhere else, the code's email form gives way to the waiting button alone.
  // The ask's failure, like the rest of it, is the controller's: a result that returns late never lands here.
  const { askEmailed, askError } = useSettingsState()
  // The ask this form is sending, so its button shows it and takes no second press.
  const [asking, setAsking] = useState(false)
  // Set before the first await, so a second press in the same frame never sends a second email.
  const askingNow = useRef(false)
  const grownupAsk = isGrownupAsk(challenge, permissions)

  const failed = challenge.status === 'error' || challenge.status === 'fail'
  // A failed ask's permissions are staged again so a retry sends the same list: a grownup ask whose own request failed,
  // or one the challenge settled as fail. A resumed ask that failed before its kind was known is not staged.
  const restage =
    (challenge.status === 'error' && grownupAsk) ||
    (challenge.status === 'fail' && challenge.challengeKind === 'parentalConsent')
  useEffect(() => {
    if (restage) setStaged((s) => (s.length > 0 ? s : challenge.permissions))
  }, [restage, challenge.permissions])
  // A staged permission that turned on is unstaged, so switching it off later does not stage it again.
  useEffect(() => {
    setStaged((s) => {
      const off = s.filter((name) => !permissions.some((p) => p.name === name && p.enabled))
      return off.length === s.length ? s : off
    })
  }, [permissions, staged])

  if (error && !isLoaded)
    return (
      <p role="alert" {...el('danger')}>
        {t.error}
      </p>
    )
  if (!isLoaded) return null

  const inFlight = challenge.status === 'sending' || challenge.status === 'pending'
  const isOn = (name: PermissionName) => permissions.some((p) => p.name === name && p.enabled)
  const toAsk = staged.filter((name) => !isOn(name))
  const isAdded = (name: PermissionName) => (inFlight ? challenge.permissions.includes(name) : staged.includes(name))
  const toggle = (name: PermissionName) =>
    setStaged((s) => (s.includes(name) ? s.filter((n) => n !== name) : [...s, name]))

  const needsEmail = !hasApproverEmail && !inFlight

  const waiting = challenge.status === 'pending' && challenge.challengeKind !== 'ageAssurance'
  // A request whose email to the linked grownup failed keeps its code; the button retries that email.
  const retryEmail = waiting && challenge.parentCode !== null && hasApproverEmail && !askEmailed

  async function ask(e: React.FormEvent) {
    e.preventDefault()
    const names = retryEmail ? challenge.permissions : toAsk
    if (names.length === 0 || askingNow.current) return
    askingNow.current = true
    setStaged([])
    setAsking(true)
    await upgrade(names, hasApproverEmail || !approverEmail ? undefined : approverEmail)
    askingNow.current = false
    setAsking(false)
  }

  // A failed ask whose kind is still unknown is shown as the grownup's, as it most likely is. Once every permission it
  // asked for is on, it is no longer a failure.
  const grownupFailed =
    (grownupAsk || (challenge.status === 'fail' && challenge.challengeKind === null)) &&
    (failed || askError !== null) &&
    !challenge.permissions.every(isOn)
  const declined = grownupFailed && challenge.status === 'fail'
  const ctaLabel = asking ? t.asking : waiting && !retryEmail ? t.waiting : t.askGrownup

  return (
    <>
      {permissions
        .filter((p) => p.managedBy !== 'PROHIBITED')
        .map((p) =>
          p.managedBy === 'GUARDIAN' ? (
            <GuardianRow
              key={p.name}
              permission={p}
              added={isAdded(p.name)}
              disabled={inFlight}
              onToggle={() => toggle(p.name)}
            />
          ) : p.verifiedAgeThreshold !== undefined && !p.enabled ? (
            <VerifyAgeRow key={p.name} permission={p} disabled={inFlight || toAsk.length > 0} />
          ) : (
            <PlayerRow key={p.name} permission={p} />
          ),
        )}
      {toAsk.length > 0 || asking || waiting ? (
        <form {...el('askForm')} onSubmit={(e) => void ask(e)}>
          {needsEmail ? (
            <>
              <label {...el('label')} htmlFor="kid-settings-approver-email">
                {strings.askAnAdult.title}
              </label>
              <p {...el('muted')}>{strings.askAnAdult.description}</p>
              <input
                {...el('input')}
                id="kid-settings-approver-email"
                type="email"
                autoComplete="email"
                placeholder={strings.askAnAdult.emailPlaceholder}
                value={approverEmail}
                onChange={(e) => setApproverEmail(e.target.value)}
              />
            </>
          ) : null}
          <button {...el('button')} type="submit" disabled={(inFlight && !retryEmail) || asking}>
            {ctaLabel}
          </button>
        </form>
      ) : null}
      {waiting && challenge.parentCode ? (
        // Keyed by request, so a code card's own refresh result never lands on a newer request's card.
        <KidParentCode key={challenge.challengeId} parentCode={challenge.parentCode} refresh={refreshParentCode} />
      ) : null}
      {waiting && challenge.parentCode && !hasApproverEmail && !askEmailed ? (
        <>
          <OrDivider />
          <ChallengeEmailForm
            key={challenge.challengeId}
            strings={strings.askAnAdult}
            id="kid-settings-code-email"
            name="askAnAdult"
            setEmail={(value) => (codeEmail.current = value)}
            submit={() => upgrade(challenge.permissions, codeEmail.current)}
          />
        </>
      ) : null}
      {grownupFailed ? (
        <p role="alert" {...el('danger')}>
          {declined
            ? t.grownupDeclined
            : hasApproverEmail
              ? t.error
              : askError?.code === 'invalid_request'
                ? strings.askAnAdult.invalidEmail
                : strings.askAnAdult.error}
        </p>
      ) : null}
    </>
  )
}

/** Tier 1: the prebuilt settings block. A titled surface wrapping <KidPermissionSettings>. */
export function KidSettings() {
  const t = useKidStrings().settings
  const el = useEl()
  return (
    <section {...el('card', 'settings')}>
      <h2 {...el('title')}>{t.title}</h2>
      <KidPermissionSettings />
    </section>
  )
}
