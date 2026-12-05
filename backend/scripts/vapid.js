// Prints a VAPID key pair for Web Push. Paste them into .env.
import("web-push").then((m) => {
  const keys = (m.default || m).generateVAPIDKeys();
  console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
});
