# Check of the features: which files a command asks about

**The rule.** In the first engine a command that names a key, certificate or password file asks exactly where it asks for `.env`: in every argument of every command, whatever the command does with the file, so also for `openssl`, `ssh -i` and `git add`. The names are `ASKED_FILES` in `packages/core/src/review/permission.ts`, the read tool's own. `.npmrc`, `.envrc` and `.git/*` ask nothing in the opened folder; public keys (`.pub`) and certificates (`.crt`, `.cer`) ask nothing in a command.

It is the question `.env` has: under "read", with the file's name. "Always allow" is kept for that file alone.

**Everyday commands that now ask**, each time until the file is answered with "Always allow":

- `openssl x509 -in cert.pem`, `openssl req -key server.key`
- `ssh -i ~/.ssh/id_ed25519 host`, `scp -i key.pem file host:`
- `git add certs/ca.pem`, `git diff server.pem`, `git show HEAD:server.key`
- `keytool -list -keystore release.jks`, `apksigner sign --ks release.keystore app.apk`
- `curl --cacert ca.pem https://example.test`, and an address that ends in such a name (`curl https://example.test/ca.pem`)
- `kubectl --kubeconfig .kube/config get pods`
- `ls server.pem`, `rm server.pem`, `cp server.pem out/`
- `ls *`, `git add *`, `grep word *` in a folder that holds such a file itself (`git add .` and `ls` ask nothing)
- `grep user.key src` and `git commit -m "add server.pem"`: a word that ends like such a file, as `process.env` and "add .env" do

**Where it differs from `.env`.** `credentials` is also a plain word, and `.key` also a property (`jq .key`, `$_.Key`). These two ask only where a file of that name is on this disk, or where the scan cannot know. So `grep -rn credentials src` stays quiet, and so does `git log -p -- credentials` for a file that is deleted.

**Where nothing asks, for `.env` and for keys alike.** A name set before the command (`GIT_SSH_COMMAND="ssh -i server.pem" git push`). `git push` over ssh names no file. Code that a line gives a program (`python3 -c "open('server.pem').read()"`, or a here document) asks like any other command.

**Open: the second engine has no such question.** Tried: `cat .env` and `cat server.pem` there ask only under "bash", which its built-in agents allow, while its read tool asks for both. Its shell tool never asks under "read".
