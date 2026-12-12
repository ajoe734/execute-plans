import { initializeApp } from 'firebase/app';
import { getAuth, signInWithPopup, GoogleAuthProvider } from 'firebase/auth';

window.audit = { bundleLoaded: true, violations: [], popupError: null };
document.addEventListener('securitypolicyviolation', (event) => {
  window.audit.violations.push({
    blockedURI: event.blockedURI,
    effectiveDirective: event.effectiveDirective,
    violatedDirective: event.violatedDirective,
  });
});
const app = initializeApp({
  apiKey: 'audit-key-not-a-credential',
  projectId: 'audit-only',
  authDomain: 'audit-only.firebaseapp.com',
});
const auth = getAuth(app);
document.querySelector('#google').addEventListener('click', async () => {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
    window.audit.popupCompleted = true;
  } catch (error) {
    window.audit.popupError = { code: error.code, message: error.message };
  }
});
