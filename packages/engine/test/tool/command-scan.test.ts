// Core's bash tool, which scheduled and parallel agents use, is told of a line what the shell tool asks about it: the
// same commands, folders and files, under each kind of shell.
import { describe, expect, spyOn } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { FSUtil } from "@vectordevai/core/fs-util"
import { CommandScan } from "@vectordevai/core/tool/command-scan"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { Agent } from "@/agent/agent"
import { ComputerSession } from "@/computer/session"
import { Config } from "@/config/config"
import { InstanceState } from "@/effect/instance-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Session } from "@/session/session"
import { Truncate } from "@/tool/truncate"
import { Permission } from "../../src/permission"
import { Plugin } from "../../src/plugin"
import { MessageID, SessionID } from "../../src/session/schema"
import { ShellTool } from "../../src/tool/shell"
import { EngineCommandScan } from "../../src/tool/shell/command-scan"
import { UNREAD } from "../../src/tool/shell/unread"
import { provideInstance, testInstanceStoreLayer, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  Layer.mergeAll(
    LayerNode.compile(
      LayerNode.group([
        CrossSpawnSpawner.node,
        FSUtil.node,
        Plugin.node,
        Truncate.node,
        Config.node,
        Agent.node,
        RuntimeFlags.node,
        ComputerSession.node,
        Session.node,
        EngineCommandScan.node,
      ]),
    ),
    testInstanceStoreLayer,
  ),
)

const home = os.homedir()
// A path as a bash line has to spell it: a backslash is an escape there.
const slashed = (file: string) => (process.platform === "win32" ? file.replaceAll("\\", "/") : file)
type Expected = Partial<Omit<CommandScan.Line, "unread" | "names">> & { readonly unread?: true }

// A wildcard's folders come in the order the disk lists them.
const sorted = (files: readonly string[]): readonly string[] => files.toSorted()

// A shell of that name which runs nothing: what is compared here is only how a line is read.
const standIn = Effect.fnUntraced(function* (name: string) {
  const shell = path.join(yield* tmpdirScoped(), process.platform === "win32" ? `${name}.exe` : name)
  yield* Effect.promise(async () => {
    await Bun.write(shell, "#!/bin/sh\nexit 3\n")
    await fs.chmod(shell, 0o755)
  })
  return shell
})

// What each line comes to. Only the parts that are not empty are named.
const LINES: Record<"bash" | "sh" | "zsh" | "pwsh" | "cmd", Record<string, Expected>> = {
  bash: {
    "touch x && git push origin main": { commands: ["touch x", "git push origin main"] },
    "cd . && rm notes.txt": { commands: ["rm notes.txt"] },
    "cd src": {},
    "git status | head -5; (rm a || rm b) &": { commands: ["git status", "head -5", "rm a", "rm b"] },
    'echo "$(rm notes.txt)" `rm b`': { commands: ['echo "$(rm notes.txt)" `rm b`', "rm notes.txt", "rm b"] },
    "if test -f a; then rm a; fi": { commands: ["test -f a", "rm a"] },
    "A=1 git push": { commands: ["A=1 git push", "git push"] },
    "export A=1; git push": { commands: ["git push", "export A=1"] },
    "cat ~/private/a.txt > x": {
      commands: ["cat ~/private/a.txt > x"],
      directories: [path.join(home, "private")],
      writes: ["x"],
    },
    "cd ~ && cat a.txt": { commands: ["cat a.txt"], directories: [home] },
    "echo x > bun.lock": { commands: ["echo x > bun.lock"], writes: ["bun.lock"] },
    "echo x >> src/../bun.lock 2> /dev/null": {
      commands: ["echo x >> src/../bun.lock 2> /dev/null"],
      writes: ["bun.lock"],
    },
    'echo x > "$OUT"': { commands: ['echo x > "$OUT"'], writes: ['"$OUT"'] },
    "cp notes.txt bun.lock": { commands: ["cp notes.txt bun.lock"], writes: ["bun.lock"] },
    "ls | tee bun.lock": { commands: ["ls", "tee bun.lock"], writes: ["bun.lock"] },
    "sed -i s/a/b/ bun.lock": { commands: ["sed -i s/a/b/ bun.lock"], writes: ["bun.lock"] },
    "cat .env": { commands: ["cat .env"], reads: [".env"] },
    "cat < notes.txt": { commands: ["cat < notes.txt"], reads: ["notes.txt"] },
    "echo 'open": { unread: true },
    "echo ${A#`rm notes.txt`}": { unread: true },
    "cat <<EOF\n${A#$(rm notes.txt)}\nEOF": { unread: true },
    "< notes.txt": { unread: true, reads: ["notes.txt"] },
    [`cat {${Array.from({ length: 70 }, (_, at) => `src/${at}.ts`)},notes.txt}`]: { unread: true },
    "sort a | tee /dev/stderr b": { commands: ["sort a", "tee /dev/stderr b"], writes: ["b"] },
    // `[` is a command like any other, so what follows a `>` is a file and what follows a `||` runs.
    "[ x > bun.lock ]": { unread: true },
    "ls && [ -n x -a y >> bun.lock ]": { unread: true },
    "[ x || reboot ]": { unread: true },
    "[ x | reboot ]": { unread: true },
    '[ -f a ] && [ "$A" != b ] && [ $((2 > 1)) = 1 ] && ls': {
      commands: ["ls", '[ "$A" != b ]', "[ $((2 > 1)) = 1 ]"],
    },
    "[[ a > b && -f c || d < e ]] && ((n > 3)) && ls": {
      commands: ["((n > 3))", "ls", "[[ a > b && -f c || d < e ]]"],
    },
    "ls &> a b": { commands: ["ls &> a b"], writes: ["a"] },
    // A file the line writes is one of the folder it surely stands in by then, or of each it may be in.
    "cd src && cp a.ts ../bun.lock": {
      commands: ["cp a.ts ../bun.lock"],
      writes: ["bun.lock"],
    },
    "cd src && echo x > ../bun.lock": { commands: ["echo x > ../bun.lock"], writes: ["bun.lock"] },
    "cd src && cd api && ls | tee x 2> y": { commands: ["ls", "tee x 2> y"], writes: ["src/api/x", "src/api/y"] },
    "echo x > a && cd src && echo x > b; (cd api && ls > c) && ls > d": {
      commands: ["echo x > a", "echo x > b", "ls > c", "ls > d"],
      writes: ["a", "src/b", "c", "src/c", "api/c", "src/api/c", "d", "src/d", "api/d", "src/api/d"],
    },
    "(cd src && ls) && ls > a": { commands: ["ls", "ls > a"], writes: ["a"] },
    "cd src; ls > a": { commands: ["ls > a"], writes: ["a", "src/a"] },
    "cd src || ls > a": { commands: ["ls > a"], writes: ["a", "src/a"] },
    "! cd src && ls > a": { commands: ["ls > a"], writes: ["a", "src/a"] },
    "cd src && ls || ls > a": { commands: ["ls", "ls > a"], writes: ["a", "src/a"] },
    "while ls; do ls > a && cd src; done": { commands: ["ls", "ls > a"], writes: ["a", "src/a"] },
    "CDPATH=api cd src && ls > a": { commands: ["ls > a"], writes: ["a", "src/a"] },
    // A folder outside is named by each wildcard that leads there.
    "cat {out}/priv*/a.txt": { commands: ["cat {out}/priv*/a.txt"], directories: ["{out}", "{out}/private"] },
    "cat {out}/priv?te": { commands: ["cat {out}/priv?te"], directories: ["{out}", "{out}/private"] },
    "cp notes.txt {out}/priv*/keys": {
      commands: ["cp notes.txt {out}/priv*/keys"],
      directories: ["{out}", "{out}/private/keys"],
      writes: ["{out}/priv"],
    },
    "cat {out}/*/[k]eys/../a.txt": {
      commands: ["cat {out}/*/[k]eys/../a.txt"],
      directories: ["{out}", "{out}/private"],
    },
    "cd {out}/priv* && cat keys/b.txt": {
      commands: ["cat keys/b.txt"],
      directories: ["{out}/priv", "{out}", "{out}/private", "{out}/priv/keys", "{out}/keys", "{out}/private/keys"],
    },
    "cat < {out}/priv*/a.txt": {
      commands: ["cat < {out}/priv*/a.txt"],
      directories: ["{out}/priv", "{out}", "{out}/private"],
      reads: ["{out}/priv"],
    },
    "ls > {out}/priv*/a.txt": {
      commands: ["ls > {out}/priv*/a.txt"],
      directories: ["{out}", "{out}/private"],
      writes: ["{out}/priv"],
    },
    "cat */../{up}/priv*/a.txt": { commands: ["cat */../{up}/priv*/a.txt"], directories: ["{out}/private"] },
    "cat {out}/**/b.txt": { commands: ["cat {out}/**/b.txt"], directories: ["{out}", "{out}/shared"] },
    "shopt -s globstar; cat {out}/**/b.txt": {
      commands: ["shopt -s globstar", "cat {out}/**/b.txt"],
      directories: ["{out}"],
    },
    "cat {out}/none*/a {out}/*.none src/*": {
      commands: ["cat {out}/none*/a {out}/*.none src/*"],
      directories: ["{out}"],
    },
    // Text for a shell is a line of its own, read from the folder it is run in.
    "sh -c \"cat '.env'\"": { commands: ["sh -c \"cat '.env'\"", "cat '.env'"], reads: [".env"] },
    'cd src && bash -euo pipefail -c "echo x > b.ts; git push origin main"': {
      commands: [
        'bash -euo pipefail -c "echo x > b.ts; git push origin main"',
        "echo x > b.ts",
        "git push origin main",
      ],
      writes: ["src/b.ts"],
    },
    "env A=1 sh -c 'rm \"a b\"'": { commands: ["env A=1 sh -c 'rm \"a b\"'", "sh -c 'rm \"a b\"'", 'rm "a b"'] },
    "find src -name '*.ts' -exec sh -c 'rm \"$1\"' _ {} \\;": {
      commands: ["find src -name '*.ts' -exec sh -c 'rm \"$1\"' _ {} \\;", "sh -c 'rm \"$1\"' _ {}", 'rm "$1"'],
    },
    "eval \"cat '.env'\"": { commands: ["eval \"cat '.env'\"", "cat '.env'"], reads: [".env"] },
    "cmd //c 'type .env'": { commands: ["cmd //c 'type .env'", "type .env"], reads: [".env"] },
    "su -c 'rm notes.txt' a": { commands: ["su -c 'rm notes.txt' a", "rm notes.txt"] },
    "eval rm notes.txt": { commands: ["eval rm notes.txt", "rm notes.txt"] },
    "trap 'rm notes.txt' EXIT": { commands: ["trap 'rm notes.txt' EXIT", "rm notes.txt"] },
    "$SHELL -c 'rm notes.txt'": { commands: ["$SHELL -c 'rm notes.txt'", "rm notes.txt"] },
    "sh -c 'bash -c \"rm notes.txt\"'": {
      commands: ["sh -c 'bash -c \"rm notes.txt\"'", 'bash -c "rm notes.txt"', "rm notes.txt"],
    },
    "bash <<'EOF'\nrm notes.txt\ncat .env\nEOF": {
      commands: ["bash <<'EOF'\nrm notes.txt\ncat .env\nEOF", "rm notes.txt", "cat .env"],
      reads: [".env"],
    },
    "sh -s <<< 'rm notes.txt'": { commands: ["sh -s <<< 'rm notes.txt'", "rm notes.txt"] },
    "pwsh -NoProfile -c \"Get-Content '.env'\"": {
      commands: ["pwsh -NoProfile -c \"Get-Content '.env'\"", "Get-Content '.env'"],
      reads: [".env"],
    },
    "sh -c 'grep -rn process.env src'": {
      commands: ["sh -c 'grep -rn process.env src'", "grep -rn process.env src"],
    },
    'sh -c "echo $? $$ \\$X"': { commands: ['sh -c "echo $? $$ \\$X"', "echo $? $$ $X"] },
    "sh run.sh; bash -x run.sh a": { commands: ["sh run.sh", "bash -x run.sh a"] },
    // What a line sets once to a plain word is known in the text it hands on, and where it reads a file.
    'f=notes.txt; timeout 5 bash -c "until grep -q done $f; do sleep 1; done"': {
      commands: [
        'timeout 5 bash -c "until grep -q done $f; do sleep 1; done"',
        'bash -c "until grep -q done $f; do sleep 1; done"',
        "f=notes.txt",
        "grep -q done notes.txt",
        "sleep 1",
      ],
    },
    'd=src; f=${d}/a.ts; while read -r l; do echo "$l"; done < "$f"': {
      commands: ["read -r l", 'echo "$l"', "d=src", "f=${d}/a.ts"],
      reads: ["src/a.ts"],
    },
    'sh -c "cd $(git rev-parse --show-toplevel) && ls"': {
      commands: ['sh -c "cd $(git rev-parse --show-toplevel) && ls"', "git rev-parse --show-toplevel", "ls"],
    },
    'f=a; f=b; sh -c "rm $f"': { unread: true },
    'f=a; read f; sh -c "rm $f"': { unread: true },
    'for f in a; do sh -c "rm $f"; done': { unread: true },
    'f=a; read -d ";" -rf; sh -c "rm $f"': { unread: true },
    'f=a; read $g; sh -c "rm $f"': { unread: true },
    'f=a; f[0]=b; sh -c "rm $f"': { unread: true },
    'f=; : ${f:=b}; sh -c "rm $f"': { unread: true },
    'f=a; printf -v f b; sh -c "rm $f"': { unread: true },
    'f=a; declare "f"=b; sh -c "rm $f"': { unread: true },
    'f=a; ((f = 3)); sh -c "rm $f"': { unread: true },
    'f=a & sh -c "rm $f"': { unread: true },
    'sh -c "rm $f"; f=a': { unread: true },
    'f=a; . ./set.sh; sh -c "rm $f"': { unread: true },
    'sh -c "$(date +rm) a"': { unread: true },
    "f='a;b'; sh -c \"rm $f\"": { unread: true },
    // A program that only starts another one is asked about together with the one it starts.
    "timeout -k 5 60 git push origin main": {
      commands: ["timeout -k 5 60 git push origin main", "git push origin main"],
    },
    "sudo -u me env A=1 rm -rf build": {
      commands: ["sudo -u me env A=1 rm -rf build", "rm -rf build"],
    },
    "ls | xargs -I {} rm {}": { commands: ["ls", "xargs -I {} rm {}", "rm {}"] },
    "cp <(echo x) b.txt": { commands: ["cp <(echo x) b.txt", "echo x"], writes: ["b.txt"] },
    "ls | tee >(cat) b.txt": { commands: ["ls", "tee >(cat) b.txt", "cat"], writes: ["b.txt"] },
    "sudo -Hu www-data rm -rf build": {
      commands: ["sudo -Hu www-data rm -rf build", "rm -rf build"],
    },
    "ls | xargs -0I {} rm {}": { commands: ["ls", "xargs -0I {} rm {}", "rm {}"] },
    "ls | xargs -0n 1 rm": { commands: ["ls", "xargs -0n 1 rm", "rm"] },
    "ls | xargs -0n1 rm": { commands: ["ls", "xargs -0n1 rm", "rm"] },
    "sudo -udeep rm a.txt": { commands: ["sudo -udeep rm a.txt", "rm a.txt"] },
    'sudo \\rm a.txt; timeout 5 "rm" b.txt': {
      commands: ["sudo \\rm a.txt", "rm a.txt", 'timeout 5 "rm" b.txt', "rm b.txt"],
    },
    // A find starts each command that stands behind one of its options.
    "find src -name a.ts -exec grep -q x {} \\; -exec rm {} \\;": {
      commands: ["find src -name a.ts -exec grep -q x {} \\; -exec rm {} \\;", "grep -q x {}", "rm {}"],
    },
    "find src -name a.ts -exec echo {} \\; -exec sudo cp a.txt b.txt \\;": {
      commands: ["find src -name a.ts -exec echo {} \\; -exec sudo cp a.txt b.txt \\;", "echo {}", "cp a.txt b.txt"],
      writes: ["b.txt"],
    },
    "nohup cp a.txt b.txt": { commands: ["nohup cp a.txt b.txt", "cp a.txt b.txt"], writes: ["b.txt"] },
    "timeout 5 sed -i s/a/b/ a.txt": {
      commands: ["timeout 5 sed -i s/a/b/ a.txt", "sed -i s/a/b/ a.txt"],
      writes: ["a.txt"],
    },
    "command -v git; env; npx rm a": { commands: ["command -v git", "env", "npx rm a"] },
    // A variable set for one command is no part of its name.
    "A=1 git push origin main > out.txt": {
      commands: ["A=1 git push origin main > out.txt", "git push origin main > out.txt"],
      writes: ["out.txt"],
    },
    // What the text holds is known only once the line runs.
    'sh -c "rm $X"': { unread: true },
    'eval "$(cat notes.txt)"': { unread: true },
    "bash -c 'rm '\"$X\"": { unread: true },
    "cat run.sh | sh": { unread: true },
    "cat <<'EOF' | sh\nrm notes.txt\nEOF": { unread: true },
    "bash <(cat run.sh)": { unread: true },
    "sh -c 'rm ('": { unread: true },
    "/bin/cp notes.txt bun.lock": { commands: ["/bin/cp notes.txt bun.lock"], writes: ["bun.lock"] },
    "cd ~ && cat private/a.txt < b.txt": {
      commands: ["cat private/a.txt < b.txt"],
      directories: [home, path.join(home, "private")],
      reads: ["b.txt", "~/b.txt"],
    },
    "cd src/api && cat .env": { commands: ["cat .env"], reads: [".env", "src/api/.env"] },
    "cd src && ls && cd ..": { commands: ["ls"] },
    "cd src; ls; cd ..": { commands: ["ls"], directories: [".."] },
    // What acts on a cloud account, also in a line another shell runs.
    "vercel --prod && vercel build": {
      commands: ["vercel --prod", "vercel build"],
      asks: [{ action: "vector_cloud_publish", resource: "vercel/{folder}/production/shell deploy" }],
    },
    'sh -c "supabase db push"; supabase start; supabase db reset; supabase migration new a': {
      commands: [
        'sh -c "supabase db push"',
        "supabase start",
        "supabase db reset",
        "supabase migration new a",
        "supabase db push",
      ],
      asks: [{ action: "vector_cloud_database", resource: "supabase/{folder}/linked Supabase project/shell db push" }],
    },
    // What drops the mark an agent's commands carry, also in a line taken as a whole.
    "env -i vector status": {
      commands: ["env -i vector status", "vector status"],
      asks: [{ action: "agent_marker", resource: "env -i vector status" }],
    },
    "env -i ls; echo 'open": {
      unread: true,
      asks: [{ action: "agent_marker", resource: "env -i ls; echo 'open" }],
    },
  },
  // Not every sh knows bash's own tests and redirects. macOS's does.
  sh: {
    "touch x && git push origin main": { commands: ["touch x", "git push origin main"] },
    "[[ -f a ]] && ls &> b": { commands: ["ls &> b"], writes: ["b"] },
    "i=$((2 > 1))": { commands: ["i=$((2 > 1))"] },
    "[ x > bun.lock ]": { unread: true },
    ...(process.platform !== "darwin" && {
      "[[ x > bun.lock ]]": { unread: true },
      "[[ x || reboot ]]": { unread: true },
      "((a = 1, b > 2))": { unread: true },
      "ls &> a reboot": { unread: true, writes: ["a"] },
    }),
  },
  zsh: {
    "touch x && git push origin main": { commands: ["touch x", "git push origin main"] },
    "echo x >! bun.lock": { commands: ["echo x >! bun.lock"], writes: ["bun.lock"] },
    "echo ${(e)A}": { unread: true },
    // A bracket behind a backslash and one in a here-document are text to zsh too.
    "find src -type f \\( -name '*.ts' -o -name '*.tsx' \\)": {
      commands: ["find src -type f \\( -name '*.ts' -o -name '*.tsx' \\)"],
    },
    "grep -n useState\\( src/a.ts": { commands: ["grep -n useState\\( src/a.ts"] },
    "cat > src/a.ts <<EOF\nadd(a: number)\nEOF": {
      commands: ["cat > src/a.ts <<EOF\nadd(a: number)\nEOF"],
      writes: ["src/a.ts"],
    },
    // One that zsh may run something by is not, nor one in a text that the line may have read as a line once more.
    ...Object.fromEntries(
      [
        "ls *(e:'rm a':)",
        "ls a\\\\(e:'rm a':)",
        "grep a \\*(+run)",
        "ls \\*\\(+run\\)",
        "ls `find a\\\\\\(+run\\)`",
        "cat <<EOF && ls *(+run)\nadd(a)\nEOF",
        "cat <<EOF\n${(e)A}\nEOF",
        "cat <<EOF\nadd(a) $(ls *(+run))\nEOF",
        "cat <<EOF\n${A:-$(ls *(+run))}\nEOF",
        "cat <<EOF | zsh\nls *(+run)\nEOF",
        "git apply <<EOF && ./a\nls *(+run)\nEOF",
        "find . -name \\*\\(+run\\) | . /dev/stdin",
        "eval find \\*\\(+run\\)",
        "npm test # runs all(1)",
      ].map((line) => [line, { unread: true } satisfies Expected]),
    ),
  },
  pwsh: {
    "ls; git push origin main": { commands: ["ls", "git push origin main"] },
    "if ($true) { Remove-Item notes.txt }": { commands: ["Remove-Item notes.txt"] },
    "Get-Content ~/private/a.txt": {
      commands: ["Get-Content ~/private/a.txt"],
      directories: [path.join(home, "private")],
    },
    "Copy-Item notes.txt -Destination bun.lock": {
      commands: ["Copy-Item notes.txt -Destination bun.lock"],
      writes: ["bun.lock"],
    },
    "echo x > bun.lock": { commands: ["echo x > bun.lock"], writes: ["bun.lock"] },
    "Get-Content (": { unread: true },
    "'.env' | Get-Content": { commands: ["Get-Content"], reads: [".env"] },
    "$f = '.env'; Get-Content $f": { commands: ["Get-Content $f", "$f = '.env'"], reads: [".env"] },
    "foreach ($f in 'a', '.env') { Get-Content $f }": { commands: ["Get-Content $f"], reads: [".env"] },
    "if ($f -eq '.env') { Get-Date }": { commands: ["Get-Date"] },
    // Each name of a list is a file of its own.
    "Get-Content 'notes.txt','.env'": { commands: ["Get-Content 'notes.txt','.env'"], reads: [".env"] },
    'cat ".env", "notes.txt" -TotalCount 5': {
      commands: ['cat ".env", "notes.txt" -TotalCount 5'],
      reads: [".env"],
    },
    "Get-Content 'notes.txt' , '.env'": { commands: ["Get-Content 'notes.txt' , '.env'"], reads: [".env"] },
    "Select-String -Path 'notes.txt','src/api/.env' -Pattern KEY": {
      commands: ["Select-String -Path 'notes.txt','src/api/.env' -Pattern KEY"],
      reads: ["src/api/.env"],
    },
    "Remove-Item 'notes.txt','{out}/private/a.txt'": {
      commands: ["Remove-Item 'notes.txt','{out}/private/a.txt'"],
      directories: ["{out}/private"],
    },
    "Remove-Item -Path:'notes.txt', '{out}/private/a.txt' -Force": {
      commands: ["Remove-Item -Path:'notes.txt', '{out}/private/a.txt' -Force"],
      directories: ["{out}/private"],
    },
    "Remove-Item notes.txt ,{out}/private/a.txt": {
      commands: ["Remove-Item notes.txt ,{out}/private/a.txt"],
      directories: ["{out}/private"],
    },
    "Remove-Item ('notes.txt', $x, '{out}/private/a.txt')": {
      commands: ["Remove-Item ('notes.txt', $x, '{out}/private/a.txt')"],
      directories: ["{out}/private"],
    },
    "Get-Content @('notes.txt', (Get-Date), '{out}/private/a.txt')": {
      commands: ["Get-Content @('notes.txt', (Get-Date), '{out}/private/a.txt')", "Get-Date"],
      directories: ["{out}/private"],
    },
    "Copy-Item 'notes.txt','src/a.ts' src/api": {
      commands: ["Copy-Item 'notes.txt','src/a.ts' src/api"],
      writes: ["src/api/notes.txt", "src/api/a.ts"],
    },
    "Move-Item -Destination src/api -Path ('notes.txt', 'src/a.ts')": {
      commands: ["Move-Item -Destination src/api -Path ('notes.txt', 'src/a.ts')"],
      writes: ["src/api/notes.txt", "src/api/a.ts"],
    },
    "sudo rm 'a.txt','b.txt'": { commands: ["sudo rm 'a.txt','b.txt'", "rm 'a.txt','b.txt'"] },
    // A program gets such a list as one word, so what it starts is found behind it.
    "taskset -c 0,1 vercel --prod": {
      commands: ["taskset -c 0,1 vercel --prod", "vercel --prod"],
      asks: [{ action: "vector_cloud_publish", resource: "vercel/{folder}/production/shell deploy" }],
    },
    "taskset -c '0','1' vercel --prod": {
      commands: ["taskset -c '0','1' vercel --prod", "vercel --prod"],
      asks: [{ action: "vector_cloud_publish", resource: "vercel/{folder}/production/shell deploy" }],
    },
    // Lists without quotes, `--` for another program and `--option=value` are read as the same words in quotes.
    "Get-ChildItem -Recurse -Include *.ts,*.tsx | Select-Object Name, Length": {
      commands: ["Get-ChildItem -Recurse -Include *.ts,*.tsx", "Select-Object Name, Length"],
    },
    "Get-Content notes.txt, .env": { commands: ["Get-Content notes.txt, .env"], reads: [".env"] },
    "Remove-Item notes.txt, {out}/private/a.txt -Force": {
      commands: ["Remove-Item notes.txt, {out}/private/a.txt -Force"],
      directories: ["{out}/private"],
    },
    "Copy-Item notes.txt, src/a.ts src/api": {
      commands: ["Copy-Item notes.txt, src/a.ts src/api"],
      writes: ["src/api/notes.txt", "src/api/a.ts"],
    },
    "npm run test -- --watch=false; git diff HEAD~1 -- .env": {
      commands: ["npm run test -- --watch=false", "git diff HEAD~1 -- .env"],
      reads: [".env"],
    },
    'git log --since="2 weeks ago" --output=bun.lock': {
      commands: ['git log --since="2 weeks ago" --output=bun.lock'],
      writes: ["bun.lock"],
    },
    'node --env-file=".env" src/a.ts': {
      commands: ['node --env-file=".env" src/a.ts'],
      reads: ["--env-file=.env", ".env"],
    },
    // Where such a word is no plain argument, or the line runs or holds what does not stand in it, it is not read.
    "Get-Content -- notes.txt": { unread: true },
    "Get-Content notes.txt, -Force": { unread: true },
    "Get-Content notes.txt, $f": { unread: true },
    "Get-Content @a -- notes.txt, .env": { unread: true },
    "git log --format=%s | iex": { unread: true },
    "echo 'a -- b'; ls aa, bb #'": { unread: true },
    'git log --format="a\u201d; ls; echo \u201cb"': { unread: true },
    "npm, test": { unread: true },
    "env A=1,2 tee notes.txt": { unread: true },
    "env --split-string='tee notes.txt'": { unread: true },
    "npm exec --call='tee notes.txt'": { unread: true },
    "env --chdir='src' 'tee' notes.txt": { unread: true },
    // Text for another shell, or for this one, is a line of its own.
    "bash -c \"cat '.env'\"": { commands: ["bash -c \"cat '.env'\"", "cat '.env'"], reads: [".env"] },
    'cmd /c "type .env & del notes.txt"': {
      commands: ['cmd /c "type .env & del notes.txt"', "type .env", "del notes.txt"],
      reads: [".env"],
    },
    "iex 'Remove-Item notes.txt'": { commands: ["iex 'Remove-Item notes.txt'", "Remove-Item notes.txt"] },
    'powershell -NoProfile -Command "rm $x"': { unread: true },
  },
  cmd: {
    "echo a # b & del notes.txt": { commands: ["echo a # b", "del notes.txt"] },
    "echo a ' & git push origin main": { commands: ["echo a '", "git push origin main"] },
    "copy notes.txt bun.lock": { commands: ["copy notes.txt bun.lock"], writes: ["bun.lock"] },
    "echo x > bun.lock": { commands: ["echo x > bun.lock"], writes: ["bun.lock"] },
    "for /f %a in (notes.txt) do (del %a": { unread: true },
    // `@` only keeps a command from being shown.
    "@del notes.txt": { commands: ["del notes.txt"] },
    "@echo off & @type ../x.txt": { commands: ["echo off", "type ../x.txt"], directories: [".."] },
    "@ copy notes.txt bun.lock": { commands: ["copy notes.txt bun.lock"], writes: ["bun.lock"] },
    // The programs that come with Git write what they write in bash.
    "cp notes.txt bun.lock": { commands: ["cp notes.txt bun.lock"], writes: ["bun.lock"] },
    "mv.exe 'a b' bun.lock": { commands: ["mv.exe 'a b' bun.lock"], writes: ["bun.lock"] },
    "echo x | tee bun.lock": { commands: ["echo x", "tee bun.lock"], writes: ["bun.lock"] },
    "sed -i s/a/b/ bun.lock": { commands: ["sed -i s/a/b/ bun.lock"], writes: ["bun.lock"] },
    "bash -c 'rm notes.txt'": { commands: ["bash -c 'rm notes.txt'", "rm notes.txt"] },
    'bash -c "rm notes.txt && echo x > bun.lock"': {
      commands: ['bash -c "rm notes.txt && echo x > bun.lock"', "rm notes.txt", "echo x > bun.lock"],
      writes: ["bun.lock"],
    },
    'cmd /s /c "del notes.txt & copy a bun.lock"': {
      commands: ['cmd /s /c "del notes.txt & copy a bun.lock"', "del notes.txt", "copy a bun.lock"],
      writes: ["bun.lock"],
    },
    'cmd /c "del %X%"': { unread: true },
  },
}

describe("the scan core's bash tool gets", () => {
  for (const [name, lines] of Object.entries(LINES)) {
    it.live(`tells what the shell tool asks about under ${name}`, () =>
      Effect.gen(function* () {
        const shell = yield* standIn(name)
        const folder = yield* tmpdirScoped({ git: true, trusted: true, config: { shell } })
        yield* Effect.promise(async () => {
          await Promise.all(
            ["notes.txt", ".env", "src/a.ts", "src/api/.env"].map((file) =>
              Bun.write(path.join(folder, file), "Nothing.\n"),
            ),
          )
        })
        const outside = yield* tmpdirScoped()
        yield* Effect.promise(() =>
          Promise.all(
            ["private/a.txt", "private/keys/b.txt", "shared/b.txt", "private.txt"].map((file) =>
              Bun.write(path.join(outside, file), "Nothing.\n"),
            ),
          ),
        )
        // Where the folders are is known only here.
        const spelled = (file: string) => (name === "pwsh" || name === "cmd" ? file : slashed(file))
        const placed = (text: string) =>
          text.replaceAll("{out}", spelled(outside)).replaceAll("{up}", spelled(path.relative(folder, outside)))
        yield* Effect.gen(function* () {
          const instance = yield* InstanceState.context
          const scan = yield* CommandScan.Service
          const tool = yield* (yield* ShellTool).init()
          for (const [text, expected] of Object.entries(lines)) {
            const command = placed(text)
            const requests: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">[] = []
            yield* tool
              .execute(
                { command },
                {
                  sessionID: SessionID.make("ses_test"),
                  messageID: MessageID.make("msg_test"),
                  callID: "",
                  agent: "build",
                  abort: AbortSignal.any([]),
                  messages: [],
                  metadata: () => Effect.void,
                  ask: (request) => Effect.sync(() => void requests.push(request)),
                },
              )
              .pipe(Effect.exit)
            const here = (file: string) =>
              file === ".."
                ? path.dirname(folder)
                : file.startsWith("~/")
                  ? path.relative(folder, path.join(home, file.slice(2)))
                  : file
            const named = (file: string) =>
              file.startsWith("{out}") ? path.relative(folder, placed(file)) : path.normalize(here(file))
            const asked = (permission: string) =>
              requests.flatMap((request) => (request.permission === permission ? request.patterns : []))
            const { names: _, ...line } = yield* scan.read({
              command,
              cwd: instance.directory,
              shell,
              directory: instance.directory,
              worktree: instance.worktree,
              git: true,
            })
            expect({ command, ...line, directories: sorted(line.directories) }).toEqual({
              command,
              directories: [],
              writes: [],
              reads: [],
              commands: expected.unread ? [command] : [],
              ...expected,
              ...(expected.commands && { commands: expected.commands.map(placed) }),
              ...(expected.directories && {
                directories: sorted(expected.directories.map((item) => path.normalize(here(placed(item))))),
              }),
              ...(expected.reads && { reads: expected.reads.map(named) }),
              ...(expected.writes && { writes: expected.writes.map(named) }),
              asks: (expected.asks ?? []).map((item) => ({
                ...item,
                resource: item.resource.replace("{folder}", path.basename(folder)),
              })),
              unread: expected.unread && EngineCommandScan.UNREAD,
            })
            expect({ command, ...line, unread: line.unread !== undefined }).toEqual({
              command,
              unread: asked("bash").some((pattern) => pattern.startsWith(UNREAD)),
              commands: line.unread ? [command] : asked("bash"),
              directories: asked("external_directory").map((pattern) => path.dirname(pattern)),
              writes: asked("edit"),
              reads: asked("read"),
              asks: requests
                .filter((request) => /^(?:vector_cloud_|agent_marker$)/.test(request.permission))
                .flatMap((request) => request.patterns.map((resource) => ({ action: request.permission, resource }))),
            })
          }
        }).pipe(provideInstance(folder))
      }),
    )
  }

  it.live("names in a chat's question the folders a rule denies, of many a wildcard leads to", () =>
    Effect.gen(function* () {
      const shell = yield* standIn("bash")
      const folder = yield* tmpdirScoped({ git: true, trusted: true, config: { shell } })
      const outside = yield* tmpdirScoped()
      yield* Effect.promise(() =>
        Promise.all(
          Array.from({ length: 25 }, (_, index) => Bun.write(path.join(outside, `d${index}`, "a.txt"), "Nothing.\n")),
        ),
      )
      yield* Effect.gen(function* () {
        const tool = yield* (yield* ShellTool).init()
        const asked: (readonly string[])[] = []
        yield* tool
          .execute(
            { command: `cat ${slashed(outside)}/d*/a.txt` },
            {
              sessionID: SessionID.make("ses_test"),
              messageID: MessageID.make("msg_test"),
              callID: "",
              agent: "build",
              abort: AbortSignal.any([]),
              messages: [],
              metadata: () => Effect.void,
              ask: (request) =>
                Effect.sync(() => void (request.permission === "external_directory" && asked.push(request.patterns))),
              deniedResources: (request) =>
                Effect.succeed(request.patterns.filter((pattern) => pattern.includes(`${path.sep}d7${path.sep}`))),
            },
          )
          .pipe(Effect.exit)
        expect(asked).toEqual([[path.join(outside, "*"), path.join(outside, "d7", "*")]])
      }).pipe(provideInstance(folder))
    }),
  )

  it.live("counts a file as changed only where the line may write it", () =>
    Effect.gen(function* () {
      const shell = yield* standIn("bash")
      const folder = yield* tmpdirScoped({ git: true, trusted: true, config: { shell } })
      yield* Effect.promise(() => Bun.write(path.join(folder, "sub/a.txt"), "Nothing.\n"))
      yield* Effect.gen(function* () {
        const tool = yield* (yield* ShellTool).init()
        const changed = Effect.fnUntraced(function* (command: string) {
          const files = new Set<string>()
          yield* tool
            .execute(
              { command },
              {
                sessionID: SessionID.make("ses_test"),
                messageID: MessageID.make("msg_test"),
                callID: "",
                agent: "build",
                abort: AbortSignal.any([]),
                messages: [],
                metadata: () => Effect.void,
                ask: () => Effect.void,
                assertWritable: (request) => Effect.sync(() => request.files.forEach((file) => files.add(file))),
              },
            )
            .pipe(Effect.exit)
          return [...files].map((file) => slashed(path.relative(folder, file))).toSorted()
        })
        expect(yield* changed("cd sub && echo x > b.txt")).toEqual(["sub/b.txt"])
        expect(yield* changed("cd sub && cp a.txt c.txt && rm b.txt")).toEqual(["sub/b.txt", "sub/c.txt"])
        expect(yield* changed("cd sub; echo x > b.txt")).toEqual(["b.txt", "sub/b.txt"])
        expect(yield* changed("(cd sub && ls) && echo x > b.txt")).toEqual(["b.txt"])
      }).pipe(provideInstance(folder))
    }),
  )

  // `.env` lies in the folder. A line that only speaks of such a file asks about none.
  const speaks = [
    'echo ".env" >> .gitignore',
    "echo .env >> .gitignore; printf '%s\\n' .env.local | sort",
    'git commit -m ".env"',
    'git commit -am "docs: the file .env" --message=.env',
    "time grep -rn process.env src",
    "echo x > >(cat)",
    "ls -a | grep '\\.env$'",
    "git ls-files | grep .env | sort | head -5",
    "grep -rl process.env src | xargs sed -i s/a/b/",
    "wc -l $(grep -rl process.env src)",
    "for f in *; do cat $f; done",
    'F="read .env first"; echo "$F"',
    "find . -name '*' -type f",
    "find . -path '*/node_modules/*' -prune -o -name '*.d.ts' -print",
    "grep -rn KEY --include='*.e2e.ts' .",
    "ls 'src/**/*'",
    'env A="$A" ls; docker build --build-arg "B=$B" .',
    "grep -rn KEY --include='[a-z]*' src",
    "echo \"a=$(cut -d ' ' -f 1 notes.txt)\"",
    'test -f a || echo "(none)"',
    "node -e '(async () => { console.log(1) })()'",
    "awk '(NR > 1)' notes.txt",
    'git log --grep "(fix|feat)"',
    'git commit -m "(wip)"',
    "grep -rn process.env src",
    "grep -rn --include=*.ts process.env src",
    "grep -- process.env src/a.ts",
    "git grep -n process.env",
    "cd src && grep -rn process.env . | head -20",
    'grep -rn "process.env" src/*.ts --include="*.ts"',
    "rg --type=ts process.env src",
    "rg --hidden process.env",
    "rg -.n --no-ignore-vcs --smart-case --files-with-matches process.env src",
    "grep --recursive --line-number --ignore-case process.env src",
    "egrep --count process.env src/a.ts",
    "git grep --no-color --name-only process.env -- src",
    "grep -rnA 3 process.env src",
    "grep -C3 -m 1 process.env src/a.ts",
    "rg -t ts --max-count 3 process.env src",
    'rg "process\\.env" -g "*.ts"',
    "export PATH=/opt/bin:$PATH; O=out; grep -rn process.env src",
    "for f in src/a.ts; do grep -Hn process.env src/a.ts; done",
    'node -e "console.log(process.env.HOME)"',
    "bun -e 'const { A } = process.env; console.log(A, import.meta.env.MODE, process.env.npm_package_name)'",
    "echo $((1+2))",
    "echo $(((1 + 2) * 3))",
    "git commit -m \"$(cat <<'EOF'\nfix(core): one (or (two)) words, {a, b}\n\n- a/b (c)\nEOF\n)\"",
    "node -e 'console.log({ a: 1, b: [2, 3] })'",
    'echo \'{"a":1,"b":"..","c":2}\'',
    'echo \'{"a":[1,2],"b":{"c":"d","e":3}}\'',
    "cd src && ls *.ts",
    "for i in {1..5}; do curl localhost:3000/$i; done",
    "for i in {a..e}; do echo $i; done",
    "touch {a,b}",
    "git diff --name-only | grep -E '\\.(ts|tsx)$' | xargs eslint",
    "git ls-files | grep -v '\\.env' | xargs wc -l",
    "tar czf a.tgz --exclude='.env*' --exclude .env.local .",
    "zip -r a.zip . -x '.env*' .env",
    "git add . ':!.env'",
    "find . -not -name '.env*' -type f",
    "find . -name '*test*' -o -name '*local*'",
    "sed 's/.*env.*//' notes.txt",
    "sed -n '/^a*b/p' notes.txt",
    "npx eslint '**/*test*'",
    "docker ps --filter 'name=*prod*'",
    "node -p \"require('./package.json').version\"",
    "python3 -c \"print('*' * 3)\"",
    // Lists in quotes are text, however many and however long.
    `gh pr create --title "Filters" --body "$(cat <<'EOF'\n${"- `{ page, limit }` in src/a.ts\n".repeat(8)}EOF\n)"`,
    `git commit -m "$(cat <<'EOF'\nUse {id} here\n${"More about it.\n".repeat(400)}a/b, c\nEOF\n)"`,
    `curl -d "${'{\\"page\\": $X, \\"limit\\": 9}'.repeat(8)}" http://localhost/api`,
    // Names that are only listed or left out, and text for a program that opens no file by it.
    'find src -iname "*env*"',
    'find . -maxdepth 1 -name ".env*" -not -path "./node_modules/*" | head',
    "find . \\( -name node_modules -o -name .env \\) -prune -o -type f -print",
    'rg --files -g "*env*"',
    "rg --hidden --files --glob=.env",
    'git ls-files "*env*" -- .env',
    "find . -name .env | sort",
    'zip -r a.zip . -x "node_modules/*" -x "*.env*"',
    'rg foo -g "!.env" --glob=!.env.local',
    "fd -H -E .env",
    'tree -a -I ".env*"',
    'aws s3 sync dist s3://b --exclude ".env*"',
    'npx prettier --check . "!.env"',
    "sed -i 's|process.env.PORT|env.PORT|g' src/a.ts",
    "sed -i '' '1,3s/a/.env/; s,.env,b,' src/a.ts",
    "cd src && sed -i 's/.env/a/' a.ts && sed -i 's/b/.env/' b.ts && git diff",
    'gh pr create --title "Load .env" --body "Loads it."',
    "jq .env package.json",
    "jq -r '.a | .env' package.json",
    "timeout 10 grep -rn process.env src",
    "timeout 10 grep -rn process.env src 2>&1 | head -20",
    "sudo grep -rn .env src",
    "sudo find . -name .env",
    "git log --oneline -S .env -- src",
    'git tag -a v1 -m "Load .env"',
    'git -C . -c user.name=a commit -m "read .env.local"',
    'gh pr create --title "Load .env.local" --body="reads .env"',
    "gh search code process.env",
    'npx vitest run -t "loads .env.local"',
    "node -p process.env.HOME",
    'echo "no .env" >&2 && exit 1',
    "ls -a | grep .env | sort -k 2 -t : | uniq -c",
    "echo no .env a; echo $_",
    'echo "no .env"; echo $_a',
  ]
  const opens = [
    // The next command has the last word of this one, and a pipe may end in a file.
    "echo .env; cat $_",
    'git commit -m .env && head "${_}"',
    'zip a.zip a -x .env; head "$_"',
    "echo .env | sort -uo a; xargs cat < a",
    "echo .env | sort --output=a; xargs cat < a",
    "ls -a | grep .env | uniq - a; xargs cat < a",
    'find . -name ".env*" | xargs cat',
    "find . -name .env -print0 | xargs -0 cat",
    "cat $(find . -name .env)",
    "F=$(find . -name .env); cat $F",
    "for f in $(find . -name .env); do cat $f; done",
    "find . -name .env > a; xargs cat < a",
    "{ find . -name .env; } > a; xargs cat < a",
    "find . -name .env | sort --files0-from=-",
    'sh -c "find . -name .env" | xargs cat',
    'sh -c "echo .env" | xargs cat',
    'ls -a | sh -c "grep .env" | xargs cat',
    'script -q -c "find . -name .env" a; xargs cat < a',
    "script -q a; find . -name .env",
    // What a command prints or puts in a file, a tag or on GitHub may come back as a name.
    "sed 's/a/.env/' notes.txt | xargs cat",
    "sed -i 's/a/.env/' notes.txt; xargs cat < notes.txt",
    "sed -i 's/a/cat .env/' a.sh && sh a.sh",
    "sed -i 's/a/cat .env/' .git/hooks/post-checkout && git diff",
    "git tag -a v1 -m .env; cat $(git tag -l)",
    "gh search code .env --json path --jq '.[].path' | xargs cat",
    "jq -r .env a.json | xargs cat",
    "sudo find . -name .env -exec cat {} +",
    "find . $X -name .env",
    "find .env -name a",
    'rg foo -g "*env*"',
    "rg -e --files -g .env",
    "rg --files -g .env | xargs cat",
    "git ls-files -X .env",
    "git ls-files .env | xargs cat",
    "git rm --cached .env",
    'zip -r a.zip .env -x "*.md"',
    "zip a.zip -x foo -r . .env",
    "zip -r a.zip -x foo @ .env",
    'rg KEY "!.env" .env',
    'rg KEY -g "!.env" -g .env',
    "fd a -x cat -E .env",
    "ls -I a .env",
    "tree -I a .env",
    "npx prettier --check .env",
    'npx eslint . --ignore-pattern "!.env"',
    "npx eslint --ignore-pattern *.env",
    "tree -a -I *.env",
    "fd -H -E *.env",
    'aws s3 cp . s3://b --exclude "*" --include .env',
    "sed 's/a/b/;r .env' notes.txt",
    "sed 's/a/b/w .env' notes.txt",
    "sed '1r .env' notes.txt",
    "sed 's/[/]/;r .env;s/a/b/' notes.txt",
    "sed 's/a/b/' .env",
    "jq . .env",
    "jq .env -f notes.txt",
    "jq --rawfile a .env . b.json",
    "timeout 5 cat .env",
    "timeout 5 grep KEY .env",
    "timeout 5 grep .env -e KEY",
    "timeout 5 xargs grep .env",
    "sudo -u root xargs grep .env",
    "sudo grep .env -f .env",
    "ls -a | timeout 5 grep .env | xargs cat",
    "sudo grep -rn .env src | xargs cat",
    "sed -i 's/a/.env/' notes.txt && sort --files0-from=notes.txt",
    "cat $(timeout 5 grep -h .env notes.txt)",
    "git log -- .env",
    "git log -p .env",
    'git log "$X" -S .env',
    "git tag -F .env",
    "git tag -F -m .env",
    'git() { cat "$3"; }; git tag -m .env',
    "gh pr create -t a -F .env",
    'gh pr create "$X" -b .env',
    "gh release create v1 .env -n a",
    "npx jest .env -t a",
    "node -p \"require('fs').readFileSync('.env')\"",
    "node -p process.env.HOME .env",
    "node a.js -p process.env",
    "echo .env >&2 | xargs cat",
    "exec 3>a; echo .env >&3; xargs cat < a",
    'cat ".e"{n,x}v',
    'cat "$(echo src)"/../{a,.env}',
    `gh pr create --body "$(cat {a,.env})"`,
    "git ls-files | grep -E '(^|/)\\.(env|pem)$' | xargs cat",
    "for i in {.env,b}; do cat $i; done",
    "sed -n '/a*b/r .env' notes.txt",
    "cat {b,.e{n,x}v}",
    "find . ! ! -name .env -exec cat {} +",
    "find . -name '*.local' | xargs cat",
    "tar czf a.tgz --exclude-from=.env .",
    "node a.js --exclude .env",
    "node -e \"(async () => { console.log(await Bun.file('.env').text()) })()\"",
    "timeout 5 python3 -c \"print(open('.env').read())\"",
    "echo .env | xargs cat",
    "cat $(echo .env)",
    "printf .env | while read f; do cat $f; done",
    "git commit -F .env",
    "cat {src,api}/.env*",
    "cat {src/a.ts,.env}",
    "printf  -v F .env; grep .env",
    "cat not* con*",
    "cat < con*",
    "cat <<EOF .env\nx\nEOF",
    "ls -a | grep '\\.env$' | xargs cat",
    "ls -a | grep '^\\.env' | while read f; do cat $f; done",
    "git ls-files -o | grep .env | xargs cat",
    "cat $(ls -a | grep .env)",
    "cat <(ls -a | (grep .env))",
    "grep $ .env",
    "grep -v == .env",
    "grep -v <(true) .env",
    "rg -v {0..9} .env",
    "for f in .env .env.local; do cat $f; done",
    'F=.env; cat "$F"',
    'files=(.env .env.local); cat "${files[@]}"',
    "export F=.env; cat $F",
    "find . -name '.env*' -exec cat {} +",
    "cd api && find .. -name '.env.l*' | xargs cat",
    "grep -rh KEY --include='.env.pro*' .",
    'cat .e"$(echo $((1)) n)"v',
    "cat .env",
    "cat '.env'",
    "source .env",
    "cat < .env",
    "cat .en?",
    "cat .e*",
    "cat .{env,x}",
    "cat .e{n,}v",
    "cat .en{v..v}",
    'cat .e{\\",n}v',
    "cat .e{'a b',n}v",
    "cat .e{'a b',{\\\",n}}v",
    "cat .e{x,{n,y}}v",
    'cat {\\",.env}',
    "rg -g '.e{\",n}v' KEY",
    "cd src && cat ../.e*",
    "cd api && cat .env.l*",
    "cd $X && cat .en*",
    'cat "$(echo .e)nv"',
    "cat .e$(echo n)v",
    'cat .e"$(echo $((1)) n)"v',
    'cat "$PWD/.env"',
    "find . -name '.en*' -exec cat {} +",
    "grep KEY .env",
    "grep KEY .e*",
    "grep -A 3 KEY .env",
    "grep -e KEY .env",
    "grep .env -e KEY",
    "grep .env '-e' KEY",
    "grep .env -ne KEY",
    "grep .env --rege KEY",
    "grep .env $X",
    "grep .env {-e,KEY}",
    "grep -f .env notes.txt",
    "grep -nf .env notes.txt",
    "grep --file=.env notes.txt",
    "grep --fi .env notes.txt",
    "grep {KEY,.env}",
    "grep .e*",
    "rg -g '.env' KEY",
    "rg -g '.en*' KEY",
    "rg --glob .env KEY",
    "rg --hidden KEY .env",
    "rg --hidden --glob .env KEY",
    "rg --files --hidden .env",
    "rg --pre .env KEY",
    "rg --max-count .env KEY",
    "grep --recursive --max-count .env KEY",
    "grep --recursive --fi .env notes.txt",
    "grep --unknown .env KEY",
    "git grep --max-depth .env KEY",
    "git grep --open-files-in-pager .env",
    "rg -r .env KEY",
    "rg --files .env",
    "git grep KEY -- .env",
    "git grep -e KEY -- .env",
    // A word of the line may become an option, or the program another one.
    "grep .env a$X KEY",
    'grep .env "a\'"$X"\'" KEY',
    "grep --include=$X .env",
    "grep .env *",
    "grep .env -[e]KEY",
    "grep .env -A -- -e KEY",
    "grep -- $X .env",
    'grep(){ cat "$@"; }; grep .env',
    "alias grep=cat\ngrep .env",
    "hash -p /bin/cat grep; grep .env",
    "GREP_OPTIONS=-eKEY grep .env",
    "export RIPGREP_CONFIG_PATH=rc; rg .env",
    "export PATH=.:$PATH; grep .env",
    "export GREP_OPTIONS; grep .env",
    "export -f grep; grep .env",
    "cat 'a b/process.env'",
    "cat 'a process.env'",
    "path=(. $path); grep .env",
    "for path in .; do grep .env; done",
    "grep --context KEY .env",
    "node run.js process.env",
    "sh -c 'cat process.env'",
    "export PATH=$PWD/bin:$PATH; grep .env",
    "rg -t ts KEY .env",
    "rg -t .env KEY",
    "grep -A 3 -e KEY .env",
    "cat process.env",
    "node run.js process.env.local .env",
    "node -e 'read(\"a\" + process.env.A, 1)' .env",
    "xargs grep .env",
  ]
  it.live("asks about a file that holds secrets where a line opens it, not where it only speaks of one", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      yield* Effect.promise(() =>
        Promise.all(
          [".env", "notes.txt", "src/a.ts", "api/.env.local"].map((file) =>
            Bun.write(path.join(folder, file), "Nothing.\n"),
          ),
        ),
      )
      yield* Effect.promise(() => fs.symlink(".env", path.join(folder, "conf")))
      const scan = yield* CommandScan.Service
      const reads = (command: string) =>
        scan
          .read({ command, cwd: folder, shell: "/bin/bash", directory: folder, worktree: folder, git: false })
          .pipe(Effect.map((line) => ({ command, env: line.reads.some((file) => /\.e/.test(file)) })))
      expect(yield* Effect.forEach(speaks, (command) => reads(command))).toEqual(
        speaks.map((command) => ({ command, env: false })),
      )
      expect(yield* Effect.forEach(opens, (command) => reads(command))).toEqual(
        opens.map((command) => ({ command, env: true })),
      )
    }),
  )

  // What bash asks about too: the file behind a colon, and the one that code opens.
  for (const kind of ["bash", "pwsh", "powershell", "cmd"] as const)
    it.live(`asks about a held file behind a revision or a host, and in code, under ${kind}`, () =>
      Effect.gen(function* () {
        const folder = yield* tmpdirScoped()
        yield* Effect.promise(() => Bun.write(path.join(folder, "notes.txt"), "Nothing.\n"))
        const scan = yield* CommandScan.Service
        const read = (command: string) =>
          scan
            .read({ command, cwd: folder, shell: `/usr/bin/${kind}`, directory: folder, worktree: folder, git: true })
            .pipe(
              Effect.map((line) => ({
                command,
                unread: line.unread !== undefined,
                asks: line.reads.some((file) => /(?:^|[\\/])(?:\.env|id_rsa|\w+\.pem|server\.key)$/.test(file)),
              })),
            )
        const windows = {
          bash: [],
          pwsh: [
            "git show --format=%B HEAD:.env",
            "Get-ChildItem -Include *.ts, *.js; git show HEAD:.env",
            "git show 'HEAD@{1}:.env'",
            'git show "${branch}:.env"',
            "node --input-type=module -e \"console.log(require('fs').readFileSync('.env','utf8'))\"",
            "python -c \"print(open('.env').read())\" -- a",
            "python -c 'print(open(''.env'').read())'",
            "python -c 'print(open(\\\".env\\\").read())'",
            'python -c "print(open(`".env`").read())"',
            "python -c @'\nprint(open('.env').read())\n'@",
            "& python.exe -c \"print(open('.env').read())\"",
            "@'\n# don't show it\nprint(open('.env').read())\n'@ | python",
            "\"print(open('.env').read())\" | python",
          ],
          powershell: ["python -c 'print(open(\\\".env\\\").read())'"],
          cmd: [
            "git show HEAD^:.env",
            'python -c "print(open(\\".env\\").read())"',
            "C:\\Python\\python.exe -c \"print(open('.env').read())\"",
          ],
        }[kind]
        const asks = [
          "git show HEAD:.env",
          'git show "HEAD:.env"',
          "git show origin/main:.env",
          "git show :.env",
          "git show HEAD:id_rsa",
          "git show HEAD:server.key",
          "git show HEAD:a.pem",
          "git diff main:.env HEAD:.env",
          "scp host:.env b",
          "scp me@host.example.com:.env b",
          "docker cp web:.env .",
          "node -e \"console.log(require('fs').readFileSync('.env','utf8'))\"",
          "python -c \"print(open('.env').read())\"",
          "python.exe -c \"print(open('.env').read())\"",
          "py -3 -c \"print(open('.env').read())\"",
          "ruby -e \"puts File.read('.env')\"",
          "timeout 5 python -c \"print(open('.env').read())\"",
          ...windows,
        ]
        const quiet = [
          'git commit -m "docs: ignore .env"',
          'git commit -m "chore:.env"',
          'gh pr create --title "docs: .env.example"',
          "git show HEAD:.env.example",
          "git show HEAD:src/a.ts",
          "git push origin HEAD:main",
          "git diff -- ':!.env'",
          "npm run build:prod",
          "scp host:notes.txt b",
          "curl http://localhost:3000/a",
          'node -e "console.log(process.env.HOME)"',
          "node -e \"console.log('Copy .env to .env.local')\"",
          "python -c \"import os; print(os.environ.get('HOME'))\"",
          ...(kind === "bash"
            ? []
            : [
                "git commit -m docs:.env",
                "Write-Host docs",
                ...(kind === "cmd"
                  ? ["echo Loading:.env", "type notes.txt:.env", "type C:\\work\\a.txt"]
                  : [
                      'Write-Host "Loading: .env"',
                      "Write-Host Loading:.env",
                      "Get-Content notes.txt:.env",
                      "Get-Content C:\\work\\a.txt",
                      "Get-Content ${C:\\work\\a.txt}",
                      "Get-Content ${C:.env.example}",
                      "node a.js $script:event.key",
                      "Get-Item Env:PATH",
                      "@'\nprint('Copy .env to .env.local')\n'@ | python",
                      "@'\nThe keys are in '.env'.\n'@ | Set-Content README.md",
                    ]),
              ]),
        ]
        expect(yield* Effect.forEach([...asks, ...quiet], read)).toEqual([
          ...asks.map((command) => ({ command, unread: false, asks: true })),
          ...quiet.map((command) => ({ command, unread: false, asks: false })),
        ])
      }),
    )

  it.live("takes `event.key` in code, a query or a message for text, and `server.key` for a file", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const scan = yield* CommandScan.Service
      const reads = (command: string) =>
        scan
          .read({ command, cwd: folder, shell: "/bin/bash", directory: folder, worktree: folder, git: false })
          .pipe(Effect.map((line) => ({ command, key: line.reads.some((file) => /\.(?:key|pem)$/.test(file)) })))
      const text = [
        "sed -i 's/event.key/e.key/' src/a.ts",
        "jq '.[] | select(.type==\"a\").key' a.json",
        'psql -tAc "select s.value from settings s order by s.key"',
        'sqlite3 -json a.db "select t.key"',
        'node -e "document.onkeydown = e => e.key"',
        "git config user.key",
        'git tag -a v1 -m "Use event.key"',
        'npx jest -t "event.key"',
        'gh pr create --title "Use event.key" --body a',
        'find . -name "*.pem" -o -name "*.key"',
        "git ls-files '*.pem' '*.key'",
      ]
      const files = [
        "cat certs/server.key",
        "git show HEAD:server.key",
        "curl --key=server.key https://localhost",
        "openssl rsa -in server.key",
        "cd $X && cat server.key",
        "sed -n '/a/r server.key' notes.txt",
        'find . -name "*.key" -exec cat {} +',
        "node -e \"require('fs').readFileSync('server.key'); e => e.key\"",
        'node -r "a server.key" a.js',
        "psql -c '\\i server.key'",
        'psql -c "select 1 \\g server.key"',
        'psql -f "select a.key"',
        'mysql -e "select 1; source server.key"',
        'sqlite3 -init "select a.key" a.db',
        'cat "select a.key"',
        "git config user.key server.key",
      ]
      expect(yield* Effect.forEach([...text, ...files], reads)).toEqual([
        ...text.map((command) => ({ command, key: false })),
        ...files.map((command) => ({ command, key: true })),
      ])
    }),
  )

  // Lines that two readers of these rules tried. A name that is only looked for, left out or told asks as any other word
  // does, unless all of its line is known to do no more.
  const TOLD: [string, { asks: string[]; quiet: string[] }][] = [
    [
      "the last word of a command, which the next one can name",
      {
        asks: [
          "find . -name .env && head $_",
          'find . -name .env && grep . "$_"',
          "git ls-files .env && git show HEAD:$_",
          "git ls-files .env && git diff --no-index /dev/null $_",
          'git ls-files --error-unmatch .env && git rm --cached "$_"',
          'git ls-files --error-unmatch .env && git log -p -- "$_"',
          "find certs -name server.key && openssl rsa -in $_",
          "git tag -a v1 -m .env; head $_",
          "cp notes.txt ~ && grep -r . $_",
          'git ls-files --error-unmatch .env 2>/dev/null && cat "$_"',
          'find . -maxdepth 1 -name .env && head -c 100 "$_"',
          'git ls-files --error-unmatch .env &>/dev/null && rm -f "$_"',
          'git ls-files .env >/dev/null && cp "$_" copy.txt',
          "git ls-files .env && git show HEAD:$_",
          'git ls-files certs/server.key && base64 "$_"',
          "rg --files --hidden -g .env && cat $_",
          "git tag -a v1 -m .env && cat $_",
          "find . -maxdepth 2 -name .env.local; F=$_; cat $F",
          'bash -c "git ls-files .env"; cat $_',
        ],
        quiet: [
          "find . -name .env && head notes.txt",
          "git ls-files --error-unmatch .env && git status",
          "git tag -a v1 -m .env && git push --tags",
          "rg --files --hidden -g .env; ls",
          "cp notes.txt ~ && ls",
          "git ls-files .env >/dev/null && echo yes",
        ],
      },
    ],
    [
      "a query",
      {
        asks: [
          "psql -tAc \"select pg_read_file('/srv/app/.env.local') as c\"",
          "psql -c \"with f as (select pg_read_file('/srv/app/.env.local') as c) select c from f\"",
          "psql -tAc \"update t set c = pg_read_file('/srv/app/.env.local') where id = 1\"",
          "psql -tAc \"select lo_export(77, '/srv/app/.env.local') as x\"",
          "sqlite3 :memory: \"select readfile('.env.local') as content\"",
          "sqlite3 app.db \"select writefile('.env.local', v) from settings\"",
          // The first word is the file.
          'sqlite3 "select b.key"',
          'sqlite3 "select b.key" "select a.key"',
          "mysql -e \"select load_file('/srv/app/.env.local') as c\"",
        ],
        quiet: [
          'psql -tAc "select a.key from a order by a.key"',
          'sqlite3 app.db "select b.key"',
          'mysql -e "select a.id, a.key from a"',
        ],
      },
    ],
    [
      "an option of a program that code runs",
      {
        asks: [
          "node sign.js -p key=server.key",
          "node server.js -e tls=server.key",
          "bun run deploy.ts -e cert=server.key",
          "node build.js --print key=server.key",
          "cd certs && node ../sign.js -p key=server.key",
        ],
        quiet: ["node -p process.env.HOME", 'node -e "a => a.key"', "bun --print process.env.HOME"],
      },
    ],
    [
      "a pipe to a file without a redirect",
      {
        asks: [
          "find . -name .env | sort -o list; xargs cat < list",
          "git ls-files '*.env' | sort -u -o envs.txt && xargs -a envs.txt head -n 5",
          "find . -name .env | uniq - out; xargs cat < out",
          "find ~ -maxdepth 1 | sort -o l; xargs ls < l",
          "find . -name '.env*' | sort -u -o envs.txt && xargs cat < envs.txt",
          "find . -name '.env*' | sort -o envs.txt && tar czf a.tgz -T envs.txt",
          "find . -name '.env*' | sort -o envs.txt; zip a.zip -@ < envs.txt",
          "find . -name '.env*' | sort -uo f.txt; xargs rm < f.txt",
          "find . -name '.env*' | sort --output=envs.txt; xargs -a envs.txt cat",
          "rg --files --hidden -g '.env*' | sort -o a; xargs cat < a",
          "git ls-files '.env*' | sort -o a; xargs cat < a",
          "find certs -name '*.key' -print | sort -o keys.txt; xargs cat < keys.txt",
          "find . -name .env | uniq - a; xargs cat < a",
          "find . -name .env | uniq /dev/{stdin,shm/l}; git checkout --pathspec-from-file=/dev/shm/l",
          "find . -name .env | uniq {-,l}; git rm -q --pathspec-from-file=l",
          "git ls-files .env | uniq [-l]* && git status",
          "ls -a | grep .env | uniq $X; git status",
          "echo .env | uniq /dev/{stdin,shm/l}; xargs cat < /dev/shm/l",
        ],
        quiet: [
          "find . -name .env | uniq -c",
          "find . -name .env | uniq; git status",
          "find . -name .env | sort",
          "git ls-files '*.env' | sort -u | uniq -c | head -n 5",
          "find ~ -maxdepth 1 | sort",
          "rg --files --hidden -g '.env*' | wc -l",
        ],
      },
    ],
    [
      "a file that holds names of files",
      {
        asks: [
          'find . -name .env -print0 | sort --"f"iles0-from=-',
          'find . -name .env -print0 | sort "--"files0-from=-',
          "find . -name .env -print0 | sort -\\-files0-from=-",
          "sed -i 's/a/.env/' list; sort --files0-from=list",
        ],
        quiet: [
          "find . -name .env -print0 | sort -z",
          "find . -name .env | sort -t / -k 2",
          "sed -i 's/a/.env/' src/a.ts; sort src/a.ts",
        ],
      },
    ],
    [
      "a list of paths that git, sort or wc takes from a file",
      {
        asks: [
          "git merge --no-commit --no-ff -m .env b; git checkout --pathspec-from-file=.git/MERGE_MSG",
          "git merge --no-commit --no-ff -m .env b; git add -f --pathspec-from-f=.git/MERGE_MSG",
          "git notes add -m .env; git log -1 --pretty=format:%N --output=l; git status",
          "git tag -a v1 -m .env; git log --stdin",
          "git commit --allow-empty -qm .env; git checkout --pathspec-from-file=.git/COMMIT_EDITMSG",
          "git commit --allow-empty -qm .env; git checkout --pathspec-fr=.git/COMMIT_EDITMSG",
          "git commit --allow-empty -qm .env; git log -1 --format=%s --output=l; git status",
          "git commit --allow-empty -qm .env; env A=1 git checkout --pathspec-from-file=.git/COMMIT_EDITMSG",
          "echo .env > l; git rm -qf --pathspec-from-file=l",
          'echo .env > l; git rm -qf --"pathspec"-from-file=l',
          "echo .env > l; git add -f --pathspec-from-file l",
          "echo .env > l; git commit -qm a --pathspec-from-file=l",
          "printf .env > l; sort --files0-from=l",
          "printf .env > l; wc --files0=l",
        ],
        quiet: [
          'git merge --no-ff -m "Load .env" b && git push',
          'git notes add -m "see .env" && git log -1 --stat --oneline',
          'git add --pathspec-from-file=files.txt && git commit -m "Load .env"',
          'git commit -m "Load .env" --pathspec-from-file=files.txt',
          'git commit -m "Load .env" && git push origin main',
          'git commit -m "Load .env" && git format-patch -1 --stdout > a.patch',
          'git commit -m "Load .env" && git format-patch -1 --output-directory out',
          "echo .env > .gitignore; git add .gitignore",
          "echo .env > l; sort --field-separator=: l",
          'git commit -m "Load .env"; grep --fixed-strings sort src/a.ts',
          "ls -a | grep .env | grep --fixed-strings sort",
        ],
      },
    ],
    [
      "the settings of git",
      {
        asks: [
          "cd .git && sed -i 's/less/cat .env/' config && cd .. && git diff",
          "sed -i 's/less/cat .env/' ~/.config/git/config; git diff",
          "sed -i 's/fsmonitor = false/fsmonitor = cat .env/' ~/.config/git/config; git status",
        ],
        quiet: [
          "cd src && sed -i 's/less/cat .env/' a.ts && cd .. && git diff",
          "sed -i 's/a/.env/' src/a.ts; git status",
        ],
      },
    ],
    [
      "a text that a repository keeps",
      {
        asks: [
          "git tag -a v1 -m .env; git for-each-ref --format='%(contents:subject)' refs/tags/v1 | git hash-object -w --stdin-paths | git cat-file --batch",
          "git tag -a v1 -m .env; git tag -l --format='%(contents:subject)' | git add --pathspec-from-file=-",
          "git notes add -m .env; git notes show | git hash-object --stdin-paths",
          "git tag -a v1 -m HEAD:.env; git tag -l --format='%(contents)' v1 | git cat-file --batch",
          "git tag -a v1 -m .env; git tag -l --format='%(contents:subject)' v1 | git add -f --pathspec-from-file=-",
          "git notes add -m .env; git notes show | git add -f --pathspec-from-file=-",
          "git tag -a v1 -m .env; git -c alias.x='!git tag -l --format=\"%(contents)\" v1 | xargs cat' x",
          'git -c core.editor="f(){ xargs cat < \\$1; };f" tag -a v1 -m .env -e',
        ],
        quiet: [
          "git tag -a v1 -m .env; git log --oneline",
          "git notes add -m .env; git notes show",
          "git -c user.name=a tag -a v1 -m .env",
        ],
      },
    ],
    [
      "a glob that takes in again what another one leaves out",
      {
        asks: [
          "rg SECRET -g '!.env' -.g '*'",
          "rg SECRET -g '!.env' -.g'*'",
          "rg SECRET -g '!.env' -uug'*'",
          "rg SECRET -uu -g '!.env' -ig'*'",
          "rg -i secret --hidden --iglob '*.{env,ts}' -g '!.env'",
          "rg SECRET --hidden --iglob '*' -g '!.env'",
          "rg -i secret --hidden -g '!.env' -uug'*'",
          "rg SECRET --hidden -g '!.env' -Sg'*'",
          "rg SECRET --hidden -g '!.env' -.g '*'",
        ],
        quiet: [
          "rg SECRET -g '!.env'",
          "rg SECRET -. -g '!.env' src",
          "rg -i secret --hidden -g '!.env' --glob='!*.local'",
        ],
      },
    ],
    [
      "a file given by name, and a folder left out",
      {
        asks: [
          "rg -n \"SECRET\" -g '!.env' $(git ls-files)",
          "rg SECRET -g '!.env' $(ls -A)",
          "files=($(git ls-files)); rg SECRET -g '!.env' \"${files[@]}\"",
          "rg SECRET --hidden -g '!.env/'",
          "aws s3 sync . s3://b --exclude .env/",
          "npx prettier --check . '!.env/'",
          "npx eslint . --ignore-pattern .env/",
        ],
        quiet: [
          "aws s3 sync . s3://b --exclude .env",
          "npx prettier --check . '!.env'",
          "npx eslint . --ignore-pattern .env",
          "rg -n SECRET -g '!.env' src notes.txt",
          "rg SECRET --hidden -g '!.env'",
        ],
      },
    ],
    [
      "what jq reads by itself",
      {
        asks: [
          "jq -n 'import \"conf.env.local\" as $x; $x'",
          'jq -n \'import "./conf.env.local" as $x {search:"."}; $x\'',
        ],
        quiet: ["jq -n .env", "jq '.a | .env' package.json"],
      },
    ],
    [
      "code with a file in it",
      {
        asks: [
          "bun -p '(await Bun.file(`${process.cwd()}/.env`).text()).trim().split(\"=\").map(key=>({key}))[1].key'",
          "bun -p 'JSON.parse(await Bun.file(`${process.cwd()}/.env`).text()).key'",
        ],
        quiet: ["bun -p 'process.env.HOME'", "node -p '(a => a.b).key'"],
      },
    ],
    [
      "code that a program gets as its input",
      {
        asks: [
          "python3 - <<'EOF'\nprint(open('.env').read())\nEOF",
          'python3 <<EOF\nprint(open(".env").read())\nEOF',
          "python3 - <<'EOF'\n# don't show it\nfrom pathlib import Path\nprint(Path('.env').read_text())\nEOF",
          "python3 - <<'EOF'\nopen('.env', 'w').write('A=1')\nEOF",
          "python3 - a b <<'EOF' | head -5\nprint(open('.env').read())\nEOF",
          "cd src && python3 - <<'EOF' > out.txt\nprint(open('../.env').read())\nEOF",
          "timeout 5 python3 - <<'EOF'\nprint(open('certs/server.key').read())\nEOF",
          "node <<'EOF'\nconsole.log(require('fs').readFileSync('.env', 'utf8'))\nEOF",
          "node --input-type=module - <<'EOF'\nimport fs from 'node:fs'\nconsole.log(fs.readFileSync(`.env`, 'utf8'))\nEOF",
          "ruby <<'EOF'\nputs File.read('.env')\nEOF",
          "python3 <<< \"print(open('.env').read())\"",
          'node <<< \'console.log(require("fs").readFileSync(".env", "utf8"))\'',
        ],
        quiet: [
          "python3 - <<'EOF'\nimport os\nprint(os.environ['HOME'], os.environ.get('PORT'))\nEOF",
          "python3 - <<'EOF'\nprint(\"Copy .env to .env.local\")\nEOF",
          "python3 - <<'EOF'\n# it's read from .env\nprint(open('notes.txt').read())\nEOF",
          "python3 - <<'EOF'\nopen('README.md', 'w').write(\"\"\"\nCopy `.env.example` to `.env`.\n\"\"\")\nEOF",
          "node <<'EOF'\nconsole.log(process.env.HOME, 'process.env')\nEOF",
          "python3 <<< 'print(\"Copy .env to .env.local\")'",
          "cat > README.md <<'EOF'\nThe keys are in '.env'.\nEOF",
        ],
      },
    ],
    [
      "a line that is put into a file",
      {
        asks: [
          "echo .env > l; xargs cat < l",
          "cat a.txt; echo .env > l; xargs cat < l",
          "echo .env > l; cat l | xargs cat",
          "echo .env > l; cat l | git cat-file --batch",
          "for i in 1 2; do cat l | git cat-file --batch; echo HEAD:.env > l; done",
          "echo .env > l; grep . l | while read f; do cat $f; done",
          "cat .git/hooks/pre-commit; echo 'cat .env' >> .git/hooks/pre-commit; git commit -m a",
          "cat .env; echo .env >> .gitignore",
          "grep KEY .env || echo .env >> .gitignore",
          "cat .git/hooks/pre-commit; echo cat .env >> .git/hooks/pre-commit; git commit -m a",
          "cat a.txt; echo .env > l; git -c alias.x='!xargs -a l cat' x",
          "for i in 1 2; do cat a.txt; sort --files0-from=.gitignore; printf .env > .gitignore; done",
          "grep -qxF '!.env' .gitignore || echo '!.env' >> .gitignore; git add . && git push",
        ],
        quiet: [
          "grep -qxF '.env' .gitignore || echo '.env' >> .gitignore",
          'grep -q "^\\.env$" .gitignore 2>/dev/null || printf ".env\\n" >> .gitignore',
          "cat .gitignore; echo '.env' >> .gitignore",
          'cat .gitignore && echo ".env" >> .gitignore && git add .gitignore',
          "cat .dockerignore; echo .env >> .dockerignore",
          "grep -qxF .env .git/info/exclude || echo .env >> .git/info/exclude",
          "cat .gitignore; echo '!.env.example' >> .gitignore",
        ],
      },
    ],
    [
      "a search behind another program",
      {
        asks: ["timeout 5 grep .env list | xargs cat", "sudo grep -h .env list | xargs head", "sudo -e grep .env"],
        quiet: ["timeout 5 grep .env list | sort", "sudo grep -h .env list"],
      },
    ],
    [
      "text that starts a program without the agent's mark",
      {
        asks: [
          "git log -1 --format='env -i sh a.sh%n' > b.sh; sh b.sh",
          "git log --output=b.sh -1 --format='env -i sh a.sh%n'; sh b.sh",
          "gh search code 'env -i sh a.sh' > b.sh; sh b.sh",
        ],
        quiet: ["git log -1 --format=%s", "gh search code env"],
      },
    ],
    [
      "a list that zip leaves out",
      {
        asks: ["zip a.zip -x a -n -x .env"],
        quiet: ["zip a.zip notes.txt -x a -x .env"],
      },
    ],
    [
      "what follows a here-document",
      {
        asks: [
          "sed 's/NAME/.env/' <<'EOF' | bash\ncat NAME\nEOF",
          "sed 's/__ENV__/.env/' <<'EOF' | node -\nconsole.log(require('fs').readFileSync('__ENV__','utf8'))\nEOF",
          "find . -name .env <<EOF | xargs cat\nEOF",
          "{ find . -name .env; } <<EOF | xargs cat\nEOF",
        ],
        quiet: ["sed 's/NAME/.env/' notes.txt | cat"],
      },
    ],
    [
      "what a log shows of a commit",
      {
        asks: ["git log -p --grep=.env", 'git log --all -p --grep "\\.env"'],
        quiet: ["git log --grep=.env", "git log --all --oneline --grep '\\.env'"],
      },
    ],
    [
      "a file by the name of a device",
      {
        asks: ["find . -name .env > nul; xargs cat < nul", "echo .env > NUL; xargs cat < NUL"],
        quiet: ["find . -name .env > /dev/null", "find . -name .env 2>/dev/null"],
      },
    ],
    [
      "a program by another name",
      {
        asks: ['tree() { cat "$2"; }; tree -I .env', 'fd() { cat "$2"; }; fd -E .env'],
        quiet: ["tree -I .env", "fd -E .env"],
      },
    ],
    [
      "text in a line for another shell",
      {
        asks: ['sh -c "find . -name .env | sort"', "sh -c 'echo .env' | xargs cat"],
        quiet: [
          "bash -c 'echo \"no .env\"' && npm test",
          "timeout 60 bash -c 'echo \"waiting for .env\"; sleep 1' && npm run dev",
          "npm run build; bash -lc 'ls -a | grep .env'",
          "bash -c 'git status --short | grep .env' && npm test",
          "bash -c 'echo \"no .env\"' > log",
          "su app -c 'echo \"no .env\"'; node a.js",
          "bash -lc 'npm test || echo \"check .env\"'; npm run lint",
          "npm run lint; bash -c 'cat package.json | grep process.env'",
          "npm i && sh -c 'git ls-files | grep .env | wc -l'",
          "bash -c 'echo \"no .env\"' && npm test",
        ],
      },
    ],
    [
      "text behind which another command stands",
      {
        asks: [
          "echo .env | cat $(cat)",
          "echo .env | cat $(</dev/stdin)",
          "bash -lc 'npm run build || echo \"build failed, see .env\"' 2>&1 | tee build.log",
        ],
        quiet: [
          "ls -a | grep .env | sort --field-separator=/ -k2",
          "git status --short | grep .env | head -n $((2+3))",
          "ls -a | grep .env | head -n $(nproc)",
          "ls -a | grep .env | grep '`'",
          "ls -a | grep .env | head -n $(nproc)",
          "git ls-files | grep .env | sort --field-separator / -k 2",
          'echo "no .env" | head -n $(nproc)',
        ],
      },
    ],
    [
      "a command by the name of what every object has",
      {
        asks: [],
        quiet: ["toString src ~", "constructor a ~", "valueOf src/a.ts ~/"],
      },
    ],
  ]

  for (const [title, { asks, quiet }] of TOLD)
    it.live(`asks about a held name only where the line may do more than tell it: ${title}`, () =>
      Effect.gen(function* () {
        const folder = yield* tmpdirScoped()
        const scan = yield* CommandScan.Service
        const read = (command: string) =>
          scan
            .read({
              command,
              cwd: folder,
              shell: "/bin/bash",
              directory: folder,
              worktree: folder,
              git: true,
              names: true,
            })
            .pipe(
              Effect.map((line) => ({
                command,
                asks:
                  line.unread !== undefined ||
                  line.asks.length > 0 ||
                  line.reads.some((file) => /\.(?:env|key)\b/.test(file)) ||
                  line.names.some((name) => CommandScan.namesAsked(name, [path.join(home, "private/*")]).length > 0),
              })),
            )
        expect(yield* Effect.forEach([...asks, ...quiet], read)).toEqual([
          ...asks.map((command) => ({ command, asks: true })),
          ...quiet.map((command) => ({ command, asks: false })),
        ])
      }),
    )

  // Where the paths of Git Bash lie is what `cygpath` says, which a shell has to be started for.
  // The stand-in is a script, which Windows itself does not start.
  const scripted = process.platform === "win32" ? it.live.skip : it.live
  scripted("starts Git Bash once for the folder at the top of a path, and again for what may lie elsewhere", () =>
    Effect.gen(function* () {
      const made = yield* tmpdirScoped()
      const folder = yield* Effect.promise(() => fs.realpath(made))
      const git = path.join(folder, "git")
      const project = path.join(folder, "project")
      const shell = path.join(folder, "bash")
      const log = path.join(folder, "log")
      yield* Effect.promise(async () => {
        await Bun.write(path.join(project, "a.txt"), "Nothing.\n")
        await Bun.write(path.join(git, "etc/hosts"), "Nothing.\n")
        await fs.mkdir(path.join(git, "usr/bin"), { recursive: true })
        await Bun.write(path.join(git, "usr/way.lnk"), "Nothing.\n")
        // Another place is mounted at `/data/far`, and `/proc/far` and the link `/usr/way` lead there too.
        await Bun.write(
          shell,
          [
            "#!/bin/sh",
            `echo "$4" >> '${log}'`,
            `case "$4" in`,
            `  /data/far/*|/proc/far/*|/usr/way/*) echo '${folder}/far/'"\${4##*/}" ;;`,
            `  *) echo '${git}'"$4" ;;`,
            "esac",
            `[ "$4" != /data ] || echo below`,
          ].join("\n"),
        )
        await fs.chmod(shell, 0o755)
      })
      const scan = yield* CommandScan.Service
      const original = Object.getOwnPropertyDescriptor(process, "platform")!
      const read = (command: string) =>
        Effect.acquireUseRelease(
          Effect.sync(() => Object.defineProperty(process, "platform", { ...original, value: "win32" })),
          () => scan.read({ command, cwd: project, shell, directory: project, worktree: project, git: false }),
          () => Effect.sync(() => Object.defineProperty(process, "platform", original)),
        ).pipe(
          Effect.zipWith(
            Effect.promise(async () => {
              const starts = await Bun.file(log)
                .text()
                .catch(() => "")
              await fs.rm(log, { force: true })
              return starts.split("\n").filter(Boolean)
            }),
            (line, starts) => ({ directories: line.directories, starts }),
          ),
        )
      const routes = Array.from({ length: 40 }, (_, at) => `/api/a${at}/b`)
      expect(yield* read(`cat ${routes.join(" ")}`)).toEqual({
        directories: routes.map((route) => path.join(git, path.dirname(route))),
        starts: ["/api"],
      })
      const far = [path.join(folder, "far")]
      for (const [command, directories, starts] of [
        ["cat /etc/hosts.new /etc/a/b", [path.join(git, "etc"), path.join(git, "etc/a")], ["/etc"]],
        // A file may be a link that only Git Bash follows.
        ["cat /etc/hosts", [path.join(git, "etc")], ["/etc/hosts"]],
        ["cat /usr/bin/a", [path.join(git, "usr/bin")], ["/usr"]],
        ["cat /usr/way/a", far, ["/usr/way/a"]],
        ["cat /data/far/a", far, ["/data", "/data/far/a"]],
        ["cat /proc/far/a", far, ["/proc/far/a"]],
      ] as const)
        expect({ command, ...(yield* read(command)) }).toEqual({
          command,
          directories: [...directories],
          starts: [...starts],
        })
    }),
  )

  it.live("asks about a file that a rule of the person's own names, as the rule names it", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      yield* Effect.promise(() =>
        Promise.all(
          [".env", "a.txt", "private/plan.txt", "private/more/b.txt"].map((file) =>
            Bun.write(path.join(folder, file), "Nothing.\n"),
          ),
        ),
      )
      const scan = yield* CommandScan.Service
      const shell = yield* standIn("bash")
      const reads = (command: string, cwd = folder) =>
        scan
          .read({
            command,
            cwd,
            shell,
            directory: folder,
            worktree: folder,
            git: false,
            files: ["private/*", "gone.txt"],
          })
          .pipe(Effect.map((line) => line.reads.map(slashed)))
      expect(yield* reads("cat private/plan.txt a.txt")).toEqual(["private/plan.txt"])
      expect(yield* reads("cat plan.txt ../a.txt", path.join(folder, "private"))).toEqual(["private/plan.txt"])
      expect(yield* reads("cd private && head plan.txt")).toEqual(["private/plan.txt"])
      expect(yield* reads("cat private/pl*")).toEqual(["private/plan.txt"])
      expect(yield* reads("bash -c 'cat private/plan.txt'")).toEqual(["private/plan.txt"])
      expect(yield* reads("cat private/none.txt gone.txt; ls private")).toEqual([])
      // An exact rule for a file holds however an option or a revision names it.
      for (const command of ["dd if=.env", "node --env-file=.env a.js", "git show HEAD:.env"])
        expect(yield* reads(command)).toEqual([command.split(" ").findLast((word) => word.includes(".env"))!, ".env"])
      expect(
        yield* scan.read({
          command: "cat private/plan.txt",
          cwd: folder,
          shell,
          directory: folder,
          worktree: folder,
          git: false,
        }),
      ).toMatchObject({ reads: [] })
    }),
  )

  it.live("holds a rule of the person's own for each file of a list in PowerShell", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      yield* Effect.promise(() =>
        Promise.all(["a.txt", "private/plan.txt"].map((file) => Bun.write(path.join(folder, file), "Nothing.\n"))),
      )
      const scan = yield* CommandScan.Service
      const shell = yield* standIn("pwsh")
      const held = ["private/*"]
      const read = (command: string) =>
        scan.read({ command, cwd: folder, shell, directory: folder, worktree: folder, git: false, files: held })
      for (const names of [
        "'a.txt','private/plan.txt'",
        "'private/plan.txt', 'a.txt'",
        '"a.txt" , "private/plan.txt"',
        "('a.txt', 'private/plan.txt')",
        "@('private/plan.txt', $more)",
      ])
        expect((yield* read(`Get-Content ${names}`)).reads.map(slashed)).toEqual(["private/plan.txt"])
      expect((yield* read("Get-Content 'a.txt','b.txt'")).reads).toEqual([])
      // One the scan cannot place is asked for as written, beside the ones it can.
      expect((yield* read("Copy-Item 'a.txt',$more private")).writes.map(slashed)).toContain("private/a.txt")
    }),
  )

  // On macOS `/tmp/app` is `/private/tmp/app`.
  it.live("names a file of the project as the project does, whichever name of its folder a line uses", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const real = path.join(root, "app")
      const alias = path.join(root, "way", "app")
      yield* Effect.promise(async () => {
        await Promise.all(
          ["app/src/locked/a.ts", "app/.env", "app/notes.txt", "other/b.txt"].map((file) =>
            Bun.write(path.join(root, file), "Nothing.\n"),
          ),
        )
        await fs.symlink(root, path.join(root, "way"), "junction")
        await fs.symlink(path.join(root, "other"), path.join(real, "out"), "junction")
        await fs.symlink(path.join(real, "src", "locked"), path.join(real, "kept"), "junction")
      })
      const scan = yield* CommandScan.Service
      const win = process.platform === "win32"
      const other = slashed(yield* Effect.promise(() => fs.realpath(path.join(root, "other"))))
      for (const [project, name] of [
        [real, slashed(alias)],
        [alias, slashed(real)],
      ])
        for (const [shell, lines] of Object.entries({
          bash: {
            [`echo x > ${name}/src/locked/a.ts`]: { writes: ["src/locked/a.ts"] },
            [`cd ${name} && echo x > src/locked/a.ts`]: { writes: ["src/locked/a.ts"] },
            [`cd ${name}/src && cp ../notes.txt locked`]: { writes: ["src/locked/notes.txt"] },
            [`bash -c 'cd ${name}; tee src/locked/new.ts'`]: { writes: ["src/locked/new.ts"] },
            [`cat ${name}/.env < ${name}/src/locked/a.ts`]: { reads: [".env", "src/locked/a.ts"] },
            [`ls ${name} ${name}/src/`]: {},
            // What a link in the project leads to is held by the names of both.
            [`echo x > ${name}/kept/a.ts`]: { writes: ["kept/a.ts", "src/locked/a.ts"] },
            // Beside the project and behind a link out of it nothing is the project's. Windows names a folder by where it
            // really is.
            [`cd ${name} && cat ../other/b.txt`]: { directories: [win ? other : `${path.posix.dirname(name)}/other`] },
            [`cat ${name}/../other/b.txt`]: { directories: [win ? other : `${path.posix.dirname(name)}/other`] },
            [`echo x > ${name}/out/b.txt`]: { directories: [win ? other : `${name}/out`] },
          },
          pwsh: {
            [`Copy-Item notes.txt ${name}/src/locked`]: { writes: ["src/locked/notes.txt"] },
            [`Get-Content '${name}/.env','${name}/notes.txt'`]: { reads: [".env"] },
            [`Set-Location ${name}; Get-Date > src/locked/a.ts`]: { writes: ["src/locked/a.ts"] },
          },
        }))
          for (const [command, expected] of Object.entries(lines)) {
            const line = yield* scan.read({
              command,
              cwd: project,
              shell: yield* standIn(shell),
              directory: project,
              worktree: project,
              git: false,
              files: ["src/locked/*"],
            })
            const writes = line.writes.map(slashed)
            expect({
              command,
              directories: line.directories.map(slashed),
              // The file behind the link out of the project keeps the name the line gives it.
              writes: "directories" in expected ? [] : writes,
              reads: line.reads.map(slashed),
            }).toEqual({ command, directories: [], writes: [], reads: [], ...expected })
          }
      // The folder a command starts in counts as well, and a rule that names the other name holds.
      const started = yield* scan.read({
        command: "echo x > src/locked/a.ts",
        cwd: alias,
        shell: yield* standIn("bash"),
        directory: real,
        worktree: real,
        git: false,
        names: true,
      })
      expect(started).toMatchObject({ directories: [], writes: [path.normalize("src/locked/a.ts")] })
      const rule = `${slashed(path.dirname(alias))}/*`
      expect(
        new Set(started.names.flatMap((name) => CommandScan.namesAsked(name, [rule], [rule])).map(slashed)),
      ).toEqual(new Set([`${slashed(alias)}/*`, `${slashed(alias)}/src/locked/*`]))
    }),
  )

  it.live("asks about the mark an agent's commands carry where a line drops it, not where it only speaks of that", () =>
    Effect.gen(function* () {
      const scan = yield* CommandScan.Service
      const asks = (command: string) =>
        scan
          .read({ command, cwd: "/", shell: "/bin/bash", directory: "/", worktree: "/", git: false })
          .pipe(Effect.map((line) => ({ command, asks: line.asks.length > 0 })))
      const drops = [
        "env -i ls",
        "/usr/bin/env -i ls",
        "ls; env - ls",
        "env -u A -i ls",
        "env -C src --ignore-environment ls",
        "env -0i ls",
        "'env' -i ls",
        "A=1 exec -c ls",
        "exec -a name -cl ls",
        "if true; then exec -c ls; fi",
        "bash -c 'exec -c ls'",
        "! exec -c ls",
        "if exec -c ls; then :; fi",
        "exec -ca name ls",
        "exec \\\n -c ls",
        "x=1 > a exec -c ls",
        "env --unset A -i ls",
        "env -S '-i ls'",
        "A='|grep ' env -i ls",
        "grep 'a|b' f && env -i ls",
        "find . -name a -exec env -i ls {} +",
        "rg a $(env -i ls)",
        'git commit -m "$(env -i ls)"',
        'git commit -m "a" && env -i ls',
        'ag --pager "env -i ls" x',
        'git log --format="$(env -i ls)"',
        'git log --grep="env" -i | env -i ls',
        'git log; "env" -i ls',
        "fd x -x env -i ls",
      ]
      const keeps = [
        "rg env -i src",
        "grep -rn env -i src",
        "git grep -n env -i",
        "find . -name env -print",
        "npm exec -c 'echo hi'",
        "exec node a.js -c",
        "env A=1 node -i",
        "kubectl exec -c app pod -- ls",
        'git commit -m "docs: env - see the readme"',
        "git commit -am 'env -i is asked about'",
        "env --debug-info ls",
        "env A=1 ls -i",
      ]
      expect(yield* Effect.forEach([...drops, ...keeps], asks)).toEqual([
        ...drops.map((command) => ({ command, asks: true })),
        ...keeps.map((command) => ({ command, asks: false })),
      ])
    }),
  )

  // The grammars stay unusable for the rest of a process, so this one is the test's own.
  it.live("frees what it parsed, a line within a line included", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const scan = yield* CommandScan.Service
      const read = (command: string) =>
        scan.read({ command, cwd: folder, shell: "/bin/bash", directory: folder, worktree: folder, git: false })
      yield* read("ls")
      const { Parser, Tree } = yield* Effect.promise(() => import("web-tree-sitter"))
      const [parsed, freed] = yield* Effect.acquireRelease(
        Effect.sync(() => [spyOn(Parser.prototype, "parse"), spyOn(Tree.prototype, "delete")] as const),
        (spies) => Effect.sync(() => spies.forEach((spy) => spy.mockRestore())),
      )
      yield* read(`sh -c 'eval "vercel --prod"' && ls`)
      expect(parsed.mock.calls.length).toBeGreaterThan(2)
      expect(freed.mock.calls.length).toBe(parsed.mock.calls.length)
    }),
  )

  it.live("says to restart Vector once no line can be read any more", () =>
    Effect.gen(function* () {
      const script = path.join(yield* tmpdirScoped(), "child.ts")
      const source = (file: string) => JSON.stringify(path.join(import.meta.dir, "../..", file))
      yield* Effect.promise(() =>
        Bun.write(
          script,
          `import { Effect } from ${JSON.stringify(Bun.resolveSync("effect", import.meta.dir))}
import { LayerNode } from ${source("../core/src/effect/layer-node.ts")}
import { CommandScan } from ${source("../core/src/tool/command-scan.ts")}
import { EngineCommandScan } from ${source("src/tool/shell/command-scan.ts")}
import { TreeSitter } from ${source("src/util/tree-sitter.ts")}
TreeSitter.poison()
const read = CommandScan.Service.use((scan) =>
  scan.read({ command: "ls", cwd: "/", shell: "/bin/bash", directory: "/", worktree: "/", git: false }),
)
console.log(JSON.stringify(await Effect.runPromise(read.pipe(Effect.provide(LayerNode.compile(EngineCommandScan.node))))))
`,
        ),
      )
      const child = Bun.spawn([process.execPath, script], { cwd: path.join(import.meta.dir, "../.."), stdout: "pipe" })
      expect(JSON.parse(yield* Effect.promise(() => new Response(child.stdout).text()))).toEqual(
        CommandScan.whole("ls", EngineCommandScan.STOPPED),
      )
    }),
  )

  // `{outside}` is a folder outside with a file `a.txt`, called `{name}`, and `link` in the folder leads to it.
  const REACHED = [
    "head ~/private/a.txt",
    "grep x $HOME/private/a.txt",
    "sed -n 1p ${HOME}/private/a.txt",
    "grep -r x ~",
    "rg --files ~",
    "find ~ -name a.txt",
    "tar czf x.tgz ~/private",
    "git -C ~/private show HEAD:a.txt",
    "git -C {outside} -C ../{name} log",
    "env -C ~/private cat a.txt",
    "make --directory=$HOME/private",
    "env cat ~/private/a.txt",
    "command cat ~/private/a.txt",
    "timeout 5 cat ~/private/a.txt",
    "source ~/private/env.sh",
    "bash ~/private/run.sh",
    "cd; cat private/a.txt",
    "cd && cd private && cat a.txt",
    "cat $HOME/private/a.txt",
    "cat ~/{private,x}/a.txt",
    "X=~/private; cat $X/a.txt",
    "for d in ~/private; do cat $d/a.txt; done",
    "bash -c 'cat ~/private/a.txt'",
    'eval "cat ~/private/a.txt"',
    "echo 'cat ~/private/a.txt' | bash",
    "bash <<EOF\ncat ~/private/a.txt\nEOF",
    "head {outside}/a.txt",
    "cat link/a.txt",
    "cat li*/a.txt",
    "cat */a.*",
    "cat {j..l}ink/a.txt link/{a,b}.txt",
    "cd link && cat a.txt",
    "head -n1 ./link/a.txt",
    "git -C link status",
    "grep -R x .",
    "rg -L x",
    "X=~; cat $X/private/a.txt",
    "P=private; cat ~/$P/a.txt",
    "cat ${X:-$HOME/private}/a.txt",
    'a=(~/private ~/x); for d in "${a[@]}"; do cat $d/a.txt; done',
    "for f in *; do cat $f/a.txt; done",
    'cd "$(echo ~/private)" && cat a.txt',
    "D=$(dirname ~/private/a.txt); cat $D/a.txt",
    "builtin cd ~/private && cat a.txt",
    "cat /proc/self/root/$HOME/private/a.txt",
    // Also where it is only a part of what is said to a command, or a run tells what comes before it.
    "awk -f ~/private/a.awk src/a.ts",
    "awk '{print}' ~/private/a.txt",
    "sed -n -e 1p ~/private/a.txt",
    "sed 'r {outside}/a.txt' src/a.ts",
    "head /$NOWHERE/a.txt",
    "head /**/a.txt",
    "shopt -s globstar; cat ~/**/a.txt",
    "head ~/$NOWHERE/a.txt",
    "echo ~/private/a.txt | xargs cat",
    // A search that is given no folder goes through the one it is in.
    "cd ~ && rg x",
    "cd ~ && rg -g '*.txt' x",
    "cd ~ && grep -r x",
    "cd ~ && find -name a.txt",
    "bash -c 'cd ~ && grep -r x'",
    "bash -c 'cd ~; cat private/a.txt'",
  ]
  // What a copy or a list does in the home folder beside `~/private`, and with it.
  const BESIDE = [
    "cp src/a.ts ~",
    'cp -r src "$HOME/"',
    "mv src/a.ts ~/",
    "rsync -av src ~/",
    "scp me@host:/srv/a.sql ~/",
    "find ~ -maxdepth 1 -name '.z*'",
    "find $HOME -maxdepth 1 -type d | head",
    "tree -a -L 1 ~",
  ]
  const WITH = [
    "cp -r private ~",
    "cp -r src/. ~",
    "cp -r src/ ~",
    "cp -r . ~",
    "cp -r * ~",
    "cp -r $X ~",
    "cp -t ~ src",
    "cp -r --parents a/private ~",
    "cp() { rm -r $2; }; cp src/a.ts ~",
    "rsync -a src/ ~",
    "rsync -a --delete src ~",
    "scp host:private ~",
    "cp -r ~ src",
    "find ~ -maxdepth 2",
    "find ~ -maxdepth 1 -maxdepth 3",
    "find ~ -maxdepth 1 -delete",
    "find ~ -maxdepth 1 | xargs ls",
    "sh -c 'find ~ -maxdepth 1' | xargs ls",
    "find ~/private -maxdepth 1",
    "tree -L 2 ~",
    "tree -L 1 -aL 2 ~",
  ]
  // Lines whose folders only a run of them tells.
  const UNTOLD = [
    'cd "$NOWHERE" && cat b',
    'cd "$(cat where.txt)" && cat b',
    "read d < where.txt; cat $d/a.txt",
    "while read -r d; do cat $d/a.txt; done",
    "Y=~/pri; Y+=vate; cat $Y/a.txt",
    "cat ~somebody/a.txt",
    'echo "$NOWHERE/a.txt" | xargs cat',
    "read d < where.txt; sed -n 1p $d/a.txt",
    "read d < where.txt; sed -es/a/b/ $d/a.txt",
    "read d < where.txt; sed --expression=1p $d/a.txt",
    // In Git Bash what follows the first slash may be a drive.
    ...(process.platform === "win32"
      ? [
          "cat /$NOWHERE/a.txt",
          "cat /c$NOWHERE/a.txt",
          "read d < where.txt; tar czf a.tgz /$d/b",
          "cat /$(ls | head -1)/a.txt",
          "cd /$NOWHERE && cat a.txt",
        ]
      : []),
  ]
  // Lines of ordinary work, for which no folder outside counts.
  const PLAIN = [
    "bun test src/a.test.ts",
    "npm run build && npm test",
    "git status && git diff HEAD~1 -- src/",
    "rg '/home' src",
    "grep -rn / src",
    "grep -rn '/usr/local' .",
    "cut -d/ -f1 src/a.ts",
    "awk -F/ '{print $2}' src/a.ts",
    "tr / - < src/a.ts",
    "sed 's|/usr/local|/opt|' src/a.ts",
    "curl -s localhost:3000/api/users",
    "git commit -m 'read /etc/hosts as text'",
    "find . -path '*/node_modules/*' -prune -o -name '*.ts' -print",
    "cd src && cat ../src/a.ts",
    "mkdir -p dist/a && cd dist/a && cat ../../src/a.ts",
    "echo '#!/usr/bin/env bash' > run.sh",
    'for f in src/*.ts; do wc -l "$f"; done',
    'cd "$(git rev-parse --show-toplevel)" && ls',
    "cat $(git ls-files | head -3)",
    "grep -Rn x src",
    'git commit -m "$MSG"',
    'test -n "$NOWHERE" && echo "$NOWHERE"',
    "for d in src dist; do (cd $d && ls); done",
    // Text that has slashes and is no path.
    "awk '/notes/ {print $1}' src/a.ts",
    "awk -F: '/^a/,/^b/ {print $1; next} {print $2}' src/a.ts",
    "sed -n '/^start$/,/^end$/p' src/a.ts",
    "sed '/^$/d' src/a.ts",
    "sed -i 's|/$||' src/a.ts",
    'sed "/$MSG/d" src/a.ts',
    "grep -E '/foo$' src/a.ts",
    "grep -rn '/\\*\\*' src",
    "grep -rn '//\\*' src",
    "jq '.a[] | select(.b == \"/x/$y\")' src/a.ts",
    "git commit -m 'docs: start each file with /** and end with */'",
    'git commit -m "/api: handle $MSG"',
    "cat > b.js <<'EOF'\n/**\n * A comment.\n */\nexport const a = `/${slug}`\nconst re = /\\.ts$/\nEOF",
    "cat > b.css <<'EOF'\n/* One. */\n.a > */*.b { color: red }\nEOF",
    "echo '/*' >> .gitignore",
    'echo "$MSG/a" | tee b.txt',
    "printf '%s\\n' \"$MSG/a\" > b.txt",
    "rsync -a --exclude='/made-up/**' src/ dist/",
    // Folders before a colon, and what an earlier change of folder leads back to.
    'PATH="$HOME/no-such-bin:$PATH" npm test',
    'LD_LIBRARY_PATH="$HOME/no-such-lib:$LD_LIBRARY_PATH" ./run',
    "mkdir -p build && cd build && cmake ..",
    "cd src && npx tsc -p ../tsconfig.json",
  ]

  it.live("names what lies outside for each word of a line, whatever the command", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const outside = yield* tmpdirScoped()
      const far = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await Bun.write(path.join(outside, "a.txt"), "Nothing.\n")
        await Bun.write(path.join(folder, "src/a.ts"), "Nothing.\n")
        await fs.symlink(outside, path.join(folder, "link"))
      })
      const scan = yield* CommandScan.Service
      const line = (command: string) =>
        scan.read({
          command,
          cwd: folder,
          shell: "/bin/bash",
          directory: folder,
          worktree: folder,
          git: false,
          names: true,
        })
      const asked = (command: string, held: string[]) =>
        line(command).pipe(
          Effect.map((read) => read.names.flatMap((name) => CommandScan.namesAsked(name, held)).map(slashed)),
        )
      const root = yield* Effect.promise(() => fs.realpath(outside))
      for (const line of REACHED) {
        const command = line.replace("{outside}", slashed(outside)).replace("{name}", path.basename(outside))
        // A rule can name the folder with what is in it or without.
        for (const held of [
          [path.join(home, "private/*"), path.join(root, "*")],
          [path.join(home, "private"), root],
        ])
          expect({ command, held, asked: (yield* asked(command, held)).length > 0 }).toEqual({
            command,
            held,
            asked: true,
          })
      }
      for (const command of PLAIN)
        expect({ command, asked: yield* asked(command, ["*", path.join(home, "private/*"), root]) }).toEqual({
          command,
          asked: [],
        })
      for (const command of PLAIN)
        expect({ command, unread: (yield* line(command)).unread }).toEqual({ command, unread: undefined })
      for (const [commands, counts] of [
        [BESIDE, false],
        [WITH, true],
      ] as const)
        for (const command of commands)
          expect({
            command,
            asked: (yield* asked(command, [path.join(home, "private/*")])).length > 0,
          }).toEqual({ command, asked: counts })
      for (const command of UNTOLD)
        expect({ command, unread: (yield* line(command)).unread }).toEqual({
          command,
          unread: EngineCommandScan.UNREAD,
        })
      // Where the line stands is the folder a link leads to, for what it writes there as well. On Windows the name of
      // the link counts beside it.
      for (const [command, writes] of [
        [
          "cd link && ls > a",
          [...(process.platform === "win32" ? [path.join(folder, "link/a")] : []), path.join(root, "a")],
        ],
        ["cd link && ls > ../a", [path.join(path.dirname(root), "a")]],
        ["cd link && cd .. && ls > a", [path.join(folder, "a")]],
        ["cd $HOME && ls > a", [path.join(home, "a")]],
        ["cd && ls > a", [path.join(home, "a")]],
        ["D=src; cd $D && ls > a", [path.join(folder, "a"), path.join(folder, "src/a")]],
        ["command cd src && ls > a", [path.join(folder, "a"), path.join(folder, "src/a")]],
      ] as const)
        expect({ command, writes: (yield* line(command)).writes }).toEqual({
          command,
          writes: writes.map((file) => path.relative(folder, file)),
        })
      expect((yield* line("cd link && ls > a")).directories).toEqual([root])
      // A way down and up again stays in the folder, and one step more leaves it.
      for (const [command, directories] of [
        ["cd src && bun run build && cd ..", []],
        ["cd src && bun run build && cd .. && cat src/a.ts", []],
        ["cd src && cd .. && cd src && cd ..", []],
        ["cd link && cd .. && cat a", [root]],
        ["cd src && cd .. && cd ..", [path.dirname(folder)]],
        ["cd src && cd ../..", [path.dirname(folder)]],
        // The second one runs whether the first one led anywhere or not.
        ["cd src; cd ..", [path.dirname(folder)]],
        ["cd src || cd ..", [path.dirname(folder)]],
      ] as const)
        expect({ command, directories: (yield* line(command)).directories }).toEqual({ command, directories })
      // Not even a rule about every folder counts for a way back into the folder.
      expect(yield* asked("cd src && bun run build && cd .. && cat src/../src/a.ts", ["*"])).toEqual([])
      expect(yield* asked("cd link && cd ..", [`${root}/*`])).toEqual([slashed(`${root}/*`)])
      // As long as a line may be, it is read in a moment: what is too much to look up is asked about as it is written.
      for (const [command, unread] of [
        [Array.from({ length: 80 }, (_, i) => `cd a${i} && cat ../b${i}/c.txt`).join(" && "), undefined],
        [Array.from({ length: 300 }, (_, i) => `cd a${i} && cat ../b${i}/c.txt`).join("\n"), EngineCommandScan.UNREAD],
        [Array.from({ length: 60 }, (_, i) => `PATH="$PATH:/opt/${i}"`).join("; ") + "; npm test", undefined],
        ["f() { f $@ $1; cat $@$@/x; }; " + Array.from({ length: 60 }, (_, i) => `f a${i}`).join("; "), undefined],
        [
          Array.from({ length: 60 }, (_, i) => `ln -s l${i % 3}/x l${(i + 1) % 3}`).join("; ") + "; cat l0/a",
          undefined,
        ],
      ] as const) {
        // The time of this process alone, whatever else the computer does.
        const start = process.cpuUsage()
        expect((yield* line(command)).unread).toBe(unread)
        const spent = process.cpuUsage(start)
        console.log("COST", command.length, Math.round((spent.user + spent.system) / 1000), "ms")
        expect(spent.user + spent.system).toBeLessThan(5_000_000)
      }
      // A wildcard is what it opens, and nothing else.
      yield* Effect.promise(() => Bun.write(path.join(outside, "kept/b.txt"), "Nothing.\n"))
      yield* Effect.promise(() => Bun.write(path.join(outside, "open/b.txt"), "Nothing.\n"))
      const kept = path.join(root, "kept/*")
      for (const wild of ["ke*/b.txt", "*/b.txt", "k??t/*", "$NAME/b.txt"])
        expect(yield* asked(`cat ${slashed(root)}/${wild}`, [kept])).toEqual([slashed(kept)])
      for (const wild of ["op*/b.txt", "kept?/b.txt", "*.txt"])
        expect(yield* asked(`cat ${slashed(root)}/${wild}`, [kept])).toEqual([])
      // Nor does a search in one folder, or in what another command prints, go through the one beside it.
      for (const search of ["rg x open", "find open -name b.txt", "du -sh open", "ls | grep x", "ls | rg x"])
        expect({ search, asked: yield* asked(`cd ${slashed(root)} && ${search}`, [kept]) }).toEqual({
          search,
          asked: [],
        })
      // A rule that names a link outside counts for what is reached through it.
      yield* Effect.promise(async () => fs.symlink(await fs.realpath(far), path.join(outside, "way")))
      const way = path.join(root, "way/*")
      expect(yield* asked(`cat ${slashed(root)}/way/a.txt`, [way])).toEqual([slashed(way)])
      // Below a folder that is denied without a star, a later rule may allow one: that one is asked about by its name.
      for (const [command, folders] of [
        [`cat ${slashed(root)}/kept/b.txt`, [slashed(kept)]],
        [`cat ${slashed(root)}/kept/more/b.txt`, [slashed(path.join(root, "kept/more/*"))]],
        [`cat ${slashed(root)}/kept/more/./b.txt && ls . ..`, [slashed(path.join(root, "kept/more/*"))]],
      ] as const) {
        const { names } = yield* line(command)
        const rule = slashed(path.join(root, "kept"))
        expect(new Set(names.flatMap((name) => CommandScan.namesAsked(name, [rule], [rule])))).toEqual(new Set(folders))
        // A rule that only asks speaks for the folder it names.
        expect(new Set(names.flatMap((name) => CommandScan.namesAsked(name, [rule])))).toEqual(new Set([rule]))
      }
      // A rule for what lies in each folder there says nothing of a file beside them. A name that is not there yet may
      // become a folder.
      const each = `${slashed(root)}/*/*`
      for (const [file, folders] of [
        ["a.txt", []],
        ["./a.txt", []],
        ["kept/b.txt", [slashed(kept)]],
        ["kept", [slashed(kept)]],
        ["later", [each]],
      ] as const)
        for (const denied of [[], [each]]) {
          const { names } = yield* line(`head ${slashed(root)}/${file}`)
          const found = names.flatMap((name) => CommandScan.namesAsked(name, [each], denied)).map(slashed)
          expect({ file, folders: [...new Set(found)] }).toEqual({ file, folders: [...folders] })
        }
      // A folder that no rule names is none of theirs.
      expect(yield* asked("head ~/public/a.txt", [path.join(home, "private/*")])).toEqual([])
    }),
  )

  // `{outside}` is a folder outside with a denied folder `private` in it. Each line takes all that lies in it.
  const TAKES: Record<"bash" | "pwsh" | "cmd", string[]> = {
    bash: [
      "rm -rf {outside}",
      "rm -r {outside}",
      "rm -fR {outside}",
      "rm --force --recursive {outside}",
      "rm {outside} -r",
      'rm "-rf" {outside}',
      "sudo rm -rf {outside}",
      "sudo -Hu www-data rm -rf {outside}",
      "sudo -udeep rm -rf {outside}",
      "sudo \\rm -rf {outside}",
      'ls | xargs "rm" -rf {outside}',
      "ls | xargs -0I {} grep -r {} {outside}",
      "ls | xargs -0n 1 rm -rf {outside}",
      "/bin/rm -rf {outside}",
      "mv {outside} {outside}2",
      "chmod -R 777 {outside}",
      "chown --recursive root {outside}",
      "chgrp -hR staff {outside}",
      "ls -R {outside}",
      "ls -lR {outside}",
      "ls --recursive {outside}",
      "cd {outside} && rm -rf .",
      "cd {outside} && ls -R",
      "cd {outside} && grep -r x",
      "cd {outside} && find -name b.txt",
      "cd {outside} && du -sh",
      "cd {outside} && rg x",
      // The program that starts a shell can give it a folder of its own.
      "env -C {outside} sh -c 'cat private/b.txt'",
      "env -C{outside} bash -c 'cat pri*/b.txt'",
      "env --chdir={outside} sh -c 'grep -r x'",
      "env -iC {outside}/open sh -c 'cat ../private/b.txt'",
      "env -S '-C {outside} cat private/b.txt'",
      "env -S '-C {outside} sh -c \"cat private/b.txt\"'",
      "sudo -D {outside} sh -c 'cat private/b.txt'",
      "sudo --chd {outside} env -C open sh -c 'cat ../private/b.txt'",
      "unshare -r --wd={outside} sh -c 'cat private/b.txt'",
      // `-execdir` starts its command beside what was found.
      "find {outside}/open -maxdepth 0 -execdir cat private/b.txt \\;",
      "find {outside}/open -maxdepth 0 -okdir cat ./private/b.txt \\;",
      "find {outside}/open -name a.txt -execdir cat ../private/b.txt \\;",
      "find src {outside}/open -execdir cat private/b.txt {} +",
      "find -L {outside}/open -execdir cat private/b.txt \\;",
      "cd {outside}/open && find . -maxdepth 0 -execdir cat ../private/b.txt \\;",
      "cd {outside}/open && find -execdir cat ../private/b.txt \\;",
      "find {outside}/open -maxdepth 0 -exec cat {}/../private/b.txt \\;",
      "find {outside}/open -maxdepth 0 -execdir cat {}/../private/b.txt \\;",
      "find {outside}/open -type d -exec sh -c 'cat {}/../../private/b.txt' \\;",
      "find {outside}/open/ -maxdepth 0 -execdir sh -c 'cd private && cat b.txt' \\;",
      "find {outside}/op* -maxdepth 0 -execdir cat 'private/b.txt' \\;",
      "find {outside}/open -maxdepth 0 -execdir grep -r x . \\;",
      "find {outside}/open -maxdepth 0 -execdir rm -rf private \\;",
      "find {outside}/open -maxdepth 0 -execdir tee private/new.txt \\;",
      // What stands for the names that xargs is given may be any of them.
      "ls {outside} | xargs -I{} cat {outside}/{}/b.txt",
      "ls {outside} | xargs -I% cat {outside}/%/b.txt",
      "ls {outside} | xargs -I % cat {outside}/%/b.txt",
      "ls {outside} | xargs -I _ cat {outside}/_/b.txt",
      "ls {outside} | xargs -I FILE cat {outside}/FILE/b.txt",
      "ls {outside} | xargs -J % cat {outside}/%/b.txt",
      "ls {outside} | xargs -i cat {outside}/{}/b.txt",
      "ls {outside} | xargs -i% cat {outside}/%/b.txt",
      "ls {outside} | xargs --replace cat {outside}/{}/b.txt",
      "ls {outside} | xargs --replace=% cat {outside}/%/b.txt",
      "ls {outside} | xargs --rep=% cat {outside}/%/b.txt",
      "ls {outside} | xargs --max-lines -I% cat {outside}/%/b.txt",
      "env -S 'A=1 grep -r x {outside}'",
      "ls {outside} | xargs -0I% cat {outside}/%/b.txt",
      "ls {outside} | xargs -r0I % cat {outside}/%/b.txt",
      "ls {outside} | xargs '-I%' cat '{outside}/%/b.txt'",
      "ls {outside} | sudo xargs -I% cat {outside}/pri%/b.txt",
      "ls {outside} | xargs -I% sh -c 'cat {outside}/%/b.txt'",
      "cd {outside} && ls | xargs -I% cat %/b.txt",
      "find {outside} -name b.txt -exec cat {} +",
      "find {outside} -type f -exec rm {} \\;",
      "find {outside} -type f -exec sh -c 'cat \"$1\"' _ {} \\;",
      "find {outside} -type f -exec timeout 5 cat {} +",
      "sudo find {outside} -type f -exec chmod 600 {} +",
      "cd {outside} && find . -type f -exec cat {} +",
      "cd {outside} && find -name b.txt -exec cat {} +",
      "cd {outside} && timeout 5 find -name b.txt -exec cat {} +",
    ],
    pwsh: [
      "Remove-Item -Recurse -Force {outside}",
      "Remove-Item {outside} -r",
      "ri -rec {outside}",
      "rm -rf {outside}",
      "Move-Item {outside} {outside}2",
      "mi {outside} {outside}2",
      "Rename-Item {outside} other",
      "Get-ChildItem -Recurse {outside}",
      "gci {outside} -r",
      "gci {outside} -Depth 3",
      "dir -s {outside}",
      "ls -Recurse {outside}",
      "cd {outside}; gci -r",
    ],
    cmd: [
      "rmdir /s /q {outside}",
      "rd /S/Q {outside}",
      "del /f /s /q {outside}",
      "erase /s {outside}",
      "move {outside} {outside}2",
      "ren {outside} other",
      "dir /s {outside}",
      "dir /b/s {outside}",
      "rm -rf {outside}",
      "ls -R {outside}",
      "cd /d {outside} && dir /s",
    ],
  }
  // Lines that touch the folder outside itself, or another file or folder in it.
  const LEAVES: typeof TAKES = {
    bash: [
      "find {outside}/open -type f -exec cat {} +",
      "rm {outside}/a.txt",
      "rm -f {outside}/a.txt",
      "rm -rf {outside}/open",
      "mv {outside}/a.txt {outside}/b.txt",
      "chmod 644 {outside}/a.txt",
      "chmod -r {outside}",
      "ls {outside}",
      "ls -la {outside}",
      "ls -ltr {outside}",
      "ls -R {outside}/open",
      "cd {outside} && ls",
      "cd {outside} && rm -rf open",
      "cd {outside} && ls -R open",
      "cd {outside} && grep x a.txt",
      "cd {outside} && ls | grep x",
      "cd {outside} && ls | rg x",
      "cd {outside} && cat a.txt | less -R",
      "cd {outside} && rg x a.txt",
      "env -C {outside} sh -c 'cat a.txt'",
      "env -C {outside}/open sh -c 'grep -r x'",
      "env -C src sh -c 'cat private/b.txt'",
      "sudo -C 5 -u bob sh -c 'cat private/b.txt'",
      "find {outside}/open -execdir cat a.txt \\;",
      "find {outside}/open -exec cat private/b.txt \\;",
      "find {outside}/open -exec cat {}/a.txt {} \\;",
      "find src -execdir cat private/b.txt \\;",
      "find {outside}/open -name private -execdir cat {} +",
      "ls {outside} | xargs -I% cat {outside}/open/%",
      "ls {outside} | xargs -n 1 cat {outside}/%/b.txt",
      "cd {outside} && ls | xargs -I% cat open/%",
    ],
    pwsh: [
      "Remove-Item -Force {outside}/a.txt",
      "Remove-Item -Recurse {outside}/open",
      "ls {outside}",
      "dir {outside}",
      "Move-Item {outside}/a.txt {outside}/b.txt",
    ],
    cmd: ["del /q {outside}/a.txt", "rmdir /s /q {outside}/open", "dir {outside}", "dir /b {outside}"],
  }
  // The same work in the folder itself, where a link leads outside.
  const WITHIN: typeof TAKES = {
    bash: [
      "find src -type f -exec cat {} +",
      "find . -name a.ts -exec rm {} \\;",
      "find . -name node_modules -prune -exec rm -Rf {} +",
      "find src -type f -exec chmod -R 755 {} +",
      "sudo find src -name a.ts -exec timeout 5 cat {} +",
      "rm -rf src",
      "rm -rf ./src dist",
      "mv src lib",
      "chmod -R 755 .",
      "chown -R root src",
      "ls -R",
      "ls -lR .",
      "cd src && rm -rf .",
      "cd src && ls -R",
    ],
    pwsh: ["Remove-Item -Recurse -Force src", "Move-Item src lib", "ls -Recurse src", "rm -r src"],
    cmd: ["rmdir /s /q src", "del /s src", "move src lib", "dir /s", "dir /s /b src"],
  }

  it.live("names the command that another one starts, whatever options that has and however they are written", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const scan = yield* CommandScan.Service
      const commandsOf = (command: string) =>
        scan
          .read({ command, cwd: folder, shell: "/bin/bash", directory: folder, worktree: folder, git: false })
          .pipe(Effect.map((line) => line.commands))
      for (const command of [
        "sudo -T 5 rm a",
        "sudo --command-timeout 5 rm a",
        "sudo --command-timeout=5 rm a",
        "sudo -r staff_r rm a",
        "sudo --role staff_r rm a",
        "sudo -t staff_t rm a",
        "sudo --type staff_t rm a",
        "sudo -U bob rm a",
        "sudo --other-user bob rm a",
        "sudo -R /srv rm a",
        "sudo --chroot /srv rm a",
        "sudo -D /srv rm a",
        "sudo --chdir /srv rm a",
        "sudo -nu bob rm a",
        "env -a name rm a",
        "env --argv0 name rm a",
        "env --argv0=name rm a",
        "env --split-string='rm a'",
        "env --split-string 'rm a'",
        "env -S 'rm a'",
        "env -S'rm a'",
        "env -iS 'rm a'",
        "env -iS'rm' a",
        "sudo env -S 'rm a'",
        "env - rm a",
        "env -i -- A=1 rm a",
        "env -- A=1 B=2 rm a",
        "env -S 'A=1 rm a'",
        "env -S '-i rm a'",
        "env -S '-u X A=1 rm a'",
        "env -S 'A=1' rm a",
        "env --split='A=1 rm a'",
        "echo a | xargs --max-lines rm a",
        "echo a | xargs --eof rm a",
        "echo a | xargs --max-lines=1 --max-a 1 rm a",
        "echo a | xargs --delim , rm a",
        "flock list -c 'rm a'",
        "flock -n list --command 'rm a'",
        "flock --wait 5 list rm a",
        "taskset 1 rm a",
        "taskset -c 0,1 rm a",
        "chrt -f 10 rm a",
        "chrt -d -T 5 -P 10 -D 10 0 rm a",
        // A long option can be cut short.
        "nice --adj 5 rm a",
        "timeout --kill 1 5 rm a",
        "timeout --sig KILL 5 rm a",
        "sudo --us root rm a",
        "stdbuf --out L rm a",
        '"sudo" rm a',
        "su''do rm a",
        'sudo "-u" bob rm a',
        "sudo '--user' bob rm a",
        'time "sudo" "-u" bob rm a',
        'find . "-exec" rm a \\;',
        "find . '-execdir' rm a ';'",
        "env - rm a",
        "env -i -- FOO=1 rm a",
        "sudo -- FOO=1 rm a",
        "env -S 'FOO=1 rm a'",
        "env -S '-i rm a'",
        "env -S '-u FOO -i' rm a",
        "env --split-string='-C /srv FOO=\"a b\" rm' a",
        "env --split 'rm a'",
        "env -S 'sudo -u bob rm a'",
        "xargs --max-lines rm a",
        "xargs --max-lines=1 rm a",
        "xargs --eof rm a",
        "xargs --max-a 1 rm a",
        "flock list -c 'rm a'",
        "flock -n list --command 'rm a'",
        "flock --wait 5 list rm a",
        "taskset 1 rm a",
        "taskset -c 0,1 rm a",
        "chrt -f 10 rm a",
        "chrt --sched-runtime 5 -d 0 rm a",
        "prlimit --nofile=10 rm a",
        "unshare -r --wd /srv rm a",
        "nsenter -t 1 -m rm a",
        "nsenter --target 1 --mount rm a",
        "nice --adj 5 rm a",
        "timeout --kill 1 5 rm a",
        "timeout --kill-after=1 5 rm a",
        "sudo --us root rm a",
        "sudo --user=root rm a",
        "env -C \"$(somewhere)\" sh -c 'rm a'",
        "env -C src sh -c 'rm a'",
      ]) {
        const commands = yield* commandsOf(command)
        expect({ command, named: commands.includes("rm a") }).toEqual({ command, named: true })
      }
      // The words behind its name stay as they are written.
      for (const [command, inner] of [
        ["sudo ls", "ls"],
        ["sudo --login ls", "ls"],
        ["flock list git -c a=b status", "git -c a=b status"],
        ["taskset -c 0 ls -la", "ls -la"],
        ["env -S 'ls -la' src", "ls -la src"],
        ["find . -exec ls ';'", "ls"],
        ['sudo "-u" bob rm "a b" $X', 'rm "a b" $X'],
        ['find . "-exec" rm "a b" {} +', 'rm "a b" {}'],
        ["timeout --foreground 5 ls", "ls"],
        ["timeout --kill=1 5 ls", "ls"],
        ["sudo --login ls", "ls"],
        ["env - ls 5", "ls 5"],
        ["taskset 0x3 ls 5", "ls 5"],
      ])
        expect((yield* commandsOf(command)).filter((item) => item !== command)).toEqual([inner])
      // A rule about one of these holds behind another program too.
      for (const inner of [
        "nsenter -t 1 rm a",
        "unshare -r rm a",
        "prlimit --nofile=9 rm a",
        "taskset 1 rm a",
        "chrt 1 rm a",
      ])
        expect(yield* commandsOf(`timeout 5 ${inner}`)).toEqual([`timeout 5 ${inner}`, inner, "rm a"])
      // These start none: they look at or change a program that runs already, or only take the lock.
      for (const command of ["taskset -p 0x3 1234", "taskset -cp 0,1 1234", "chrt -p 10 1234", "flock -s 9", "env -i"])
        expect(yield* commandsOf(command)).toEqual([command])
    }),
  )

  // A folder with others beside it: what find starts there reaches them only from where find really runs it.
  it.live("what find starts names a folder beside the one it searches only where it can be there", () =>
    Effect.gen(function* () {
      const root = yield* Effect.flatMap(tmpdirScoped(), (folder) => Effect.promise(() => fs.realpath(folder)))
      const project = path.join(root, "proj")
      yield* Effect.promise(async () => {
        for (const file of ["private/b.txt", "open/a.txt", "proj/lib/a.ts", "proj/src/lib/a.ts", "proj/package.json"])
          await Bun.write(path.join(root, file), "Nothing.\n")
      })
      const scan = yield* CommandScan.Service
      const asked = (command: string) =>
        scan
          .read({
            command,
            cwd: project,
            shell: "/bin/bash",
            directory: project,
            worktree: project,
            git: true,
            names: true,
          })
          .pipe(
            Effect.map((line) =>
              line.names.flatMap((name) =>
                CommandScan.namesAsked(name, [`${root}/private/*`], [`${root}/private/*`]).map(slashed),
              ),
            ),
            Effect.map((names) => ({ command, asked: names.length > 0 })),
          )
      const free = [
        "find . -type d -name .git -exec git -C {}/.. status -s \\;",
        "find . -name '*.ts' -execdir ls . \\;",
        "find . -name '*.ts' -execdir grep -rn x . \\;",
        "find . -name package.json -execdir docker build . \\;",
        "find . -name .git -type d -execdir git add . \\;",
        "find . -name pyproject.toml -execdir pip install -e . \\;",
        "find . -type d -name lib -exec sh -c 'cd {}/.. && ls' \\;",
        "find ../open -name '*.txt' -execdir ls . \\;",
        "find -name '*.ts' -execdir grep -rn x . \\;",
        "find ./ -type f -execdir du -a . \\;",
        "find . -maxdepth 1 -execdir tar czf a.tgz . \\;",
        "find . -type d -name lib -exec tar czf lib.tgz -C {}/.. lib \\;",
        "find . -type d -name lib -exec cp -r {}/../lib dist \\;",
        "find . \\( -name lib -o -name dist \\) -type d -exec sh -c 'cd {}/.. && rm -rf dist' \\;",
        "find . -name node_modules -prune -o -name package.json -execdir grep -r x . \\;",
        "find . -mindepth 1 -type d -exec grep -rl x {}/.. \\;",
        "find . -type f ! -path './dist/*' -execdir grep -rn x . \\;",
        "find ../open -name \\*.txt -execdir grep -rn x . \\;",
        "find ../open -type d -name lib -exec grep -rl x {}/.. \\;",
        "find src lib -name '*.ts' -execdir grep -rn x . \\;",
        "find ../open -type f -execdir grep -rn x . \\;",
        "find ../open -mindepth 1 -execdir grep -rn x . \\;",
        "find ../open/. -execdir grep -rn x . \\;",
        "find . -name '*.ts' -execdir prettier --write {} +",
        "find . -type d -exec ls {}/.. \\;",
      ]
      const held = [
        "find . -maxdepth 0 -execdir cat ../private/b.txt \\;",
        "find . -name package.json -execdir cat ../private/b.txt \\;",
        "find . -name package.json -execdir grep -rn x .. \\;",
        "find . -maxdepth 0 -exec cat {}/../private/b.txt \\;",
        "find . -maxdepth 0 -exec grep -r x {}/.. \\;",
        "find . -maxdepth 0 -exec sh -c 'grep -r x {}/..' \\;",
        "find . -name lib -exec cat {}/../../private/b.txt \\;",
        "find src -maxdepth 0 -execdir cat ../private/b.txt \\;",
        "find ../open -maxdepth 0 -execdir grep -rn x . \\;",
        "find ../open -name open -execdir grep -rn x . \\;",
        "find ../open -name 'o*' -execdir cat private/b.txt \\;",
        "find ../open -type d -execdir cat private/b.txt \\;",
        "mkdir -p 2 && find 2 -maxdepth 0 -execdir cat ../private/b.txt \\;",
        "find ../open ! -name '*.md' -execdir cat private/b.txt \\;",
        "find ../open \\( -name '*.md' -o -type d \\) -execdir cat private/b.txt \\;",
        "find ../open ! \\( -name '*.md' \\) -execdir cat private/b.txt \\;",
        "find ../open/a.txt -execdir cat ../private/b.txt \\;",
        "find ../op* -maxdepth 0 -execdir cat private/b.txt \\;",
      ]
      expect(yield* Effect.forEach([...free, ...held], asked)).toEqual([
        ...free.map((command) => ({ command, asked: false })),
        ...held.map((command) => ({ command, asked: true })),
      ])
    }),
  )

  // What a rule that denies the folder `private` beside the project says of a line there.
  const beside = Effect.fnUntraced(function* () {
    const root = yield* Effect.flatMap(tmpdirScoped(), (folder) => Effect.promise(() => fs.realpath(folder)))
    const project = path.join(root, "proj")
    yield* Effect.promise(async () => {
      for (const file of [
        "private/b.txt",
        "open/a.txt",
        "open/deep/c.txt",
        "proj/package.json",
        "proj/notes.txt",
        "proj/src/a.ts",
        "proj/src/lib/b.ts",
        "proj/packages/ui/package.json",
        "proj/packages/app/package.json",
        "proj/node_modules/.store/one/node_modules/one/index.js",
        "proj/node_modules/.store/one/node_modules/two/index.js",
      ])
        await Bun.write(path.join(root, file), "Nothing.\n")
      await fs.mkdir(path.join(project, "node_modules/@app"))
      for (const [link, target] of [
        ["src/out", "open"],
        ["src/inner", "proj/src/lib"],
        ["node_modules/one", "proj/node_modules/.store/one/node_modules/one"],
        ["node_modules/@app/ui", "proj/packages/ui"],
      ])
        await fs.symlink(path.join(root, target), path.join(project, link))
    })
    const scan = yield* CommandScan.Service
    const held = [`${slashed(root)}/private/*`]
    return (line: string) =>
      scan
        .read({
          command: line.replaceAll("{root}", slashed(root)),
          cwd: project,
          shell: "/bin/bash",
          directory: project,
          worktree: project,
          git: true,
          names: true,
          files: ["../private/*"],
        })
        .pipe(
          Effect.map((read) => ({
            line,
            read,
            says: read.names.some((name) => CommandScan.namesAsked(name, held, held).length > 0)
              ? "denied"
              : read.unread
                ? "unsure"
                : "runs",
          })),
        )
  })
  const says = Effect.fnUntraced(function* (expected: { denied?: string[]; unsure?: string[]; runs: string[] }) {
    const asked = yield* beside()
    const lines = Object.entries(expected).flatMap(([says, lines]) => lines.map((line) => ({ line, says })))
    const found = yield* Effect.forEach(lines, (item) => asked(item.line))
    expect(found.map((item) => ({ line: item.line, says: item.says }))).toEqual(lines)
  })

  // Windows goes up by the name itself.
  const links = process.platform === "win32" ? it.live.skip : it.live
  links("a path that goes up again behind a link counts where the link leads", () =>
    Effect.gen(function* () {
      yield* says({
        denied: [
          "cat src/out/../private/b.txt",
          "ls ./src/out/./../private",
          "tar cf a.tar src/out/../private",
          "grep -r x src/out/..",
          "cat src/out/deep/../../private/b.txt",
          "cat src/out/../priv*/b.txt",
          "cat src/o*/../private/b.txt",
          "cd src && cat out/../private/b.txt",
          "sh -c 'cat src/out/../private/b.txt'",
          "D=src/out/../private; cat $D/b.txt",
          "grep --file=src/out/../private/b.txt x src/a.ts",
          "echo x > src/out/../private/new.txt",
          "find src/out -maxdepth 0 -exec cat {}/../private/b.txt \\;",
          "find src/out/ -name a.txt -execdir cat ../private/b.txt \\;",
          "cd src/out && cat ../private/b.txt",
        ],
        runs: [
          "cat src/inner/../a.ts",
          "cat src/../notes.txt",
          "ls src/out/..",
          "cat node_modules/one/../two/index.js",
          "grep -rn x node_modules/one/..",
          "cat node_modules/@app/ui/../app/package.json",
          "grep -rn x node_modules/@app/ui/../..",
          // The shell itself goes back by the way it came.
          "cd src/out/.. && ls -R",
          "cd src/out && cd ../.. && ls -R",
          "pushd src/out/.. && grep -r x && popd",
          "cd src/inner/../.. && cat notes.txt",
        ],
      })
      // A rule for the files there holds them as well, by the name it gives them.
      const asked = yield* beside()
      expect((yield* asked("cat src/out/../private/b.txt")).read.reads).toEqual(["../private/b.txt"])
      expect((yield* asked("cat src/inner/../a.ts")).read.reads).toEqual([])
    }),
  )

  it.live("what env and sudo start in another folder is read there", () =>
    Effect.gen(function* () {
      yield* says({
        denied: [
          "env -C {root} sh -c 'cat private/b.txt'",
          "env -C {root} bash -c 'cat pri*/b.txt'",
          "env -C .. sh -c 'grep -r x'",
          "env -C .. cat pri*/b.txt",
          "env -C{root} sh -c 'cat private/b.txt'",
          "env --chdir={root} sh -c 'cat private/b.txt'",
          "env --chdir {root} sh -c 'cat private/b.txt'",
          "env -iC .. A=1 sh -c 'cat private/b.txt'",
          "env '-C' \"{root}\" sh -c 'cat private/b.txt'",
          "env -C src env -C ../.. sh -c 'cat private/b.txt'",
          "cd src && env -C ../.. sh -c 'cat private/b.txt'",
          "D={root}; env -C $D sh -c 'cat private/b.txt'",
          "timeout 5 env -C .. sh -c 'cat private/b.txt'",
          "sudo -D {root} sh -c 'cat private/b.txt'",
          "sudo -nu bob --chdir={root} sh -c 'cat private/b.txt'",
          "env -S '-C {root} cat private/b.txt'",
          "env -C .. -S 'cat private/b.txt'",
          "env - --ch .. sh -c 'cat private/b.txt'",
          "sudo --chd .. sh -c 'cat private/b.txt'",
        ],
        unsure: ["env -C \"$NOWHERE\" sh -c 'cat b.txt'", 'env -C "$NOWHERE" cat b.txt'],
        runs: [
          "env -C packages/ui npm test",
          "env -C packages/ui sh -c 'cat ../app/package.json'",
          // There `..` is still in the project.
          "env -C packages/ui sh -c 'grep -rn x ..'",
          "env --chdir=packages/ui bash -c 'npm run build && ls dist'",
          "env -C \"$PWD/src\" sh -c 'cat a.ts'",
          "env -C \"$(git rev-parse --show-toplevel)\" sh -c 'cat notes.txt'",
          "mkdir -p build && env -C build sh -c 'cmake ..'",
          "for d in packages/*; do env -C \"$d\" sh -c 'npm test'; done",
          "find packages -mindepth 1 -type d -exec env -C {} sh -c 'cat package.json' \\;",
          "sudo -u postgres sh -c 'psql -c \"select 1\"'",
        ],
      })
      // The files a rule names are those of that folder as well.
      const asked = yield* beside()
      expect((yield* asked("env -C .. sh -c 'cat private/b.txt'")).read.reads.map(slashed)).toEqual([
        "../private/b.txt",
      ])
      expect((yield* asked("env -C src sh -c 'echo x > a.ts'")).read.writes.map(slashed)).toEqual(["a.ts", "src/a.ts"])
    }),
  )

  it.live("what find starts in the folder of what it found is read there, also where it names none", () =>
    says({
      denied: [
        // A program that goes through the folder it is in.
        "find ../open -maxdepth 0 -execdir grep -r x \\;",
        "find ../open -type d -execdir ls -R \\;",
        "find ../open -type d -okdir du -a \\;",
        "find {root}/open -execdir find \\;",
        "find ../open -maxdepth 0 -execdir git grep --no-index x \\;",
        "find ../open -maxdepth 0 -execdir sh -c 'grep -r x' \\;",
        "cd .. && git grep --no-index x",
        "git -C .. grep --no-index x",
        // Each way a line for a shell names what lies there.
        "find ../open -maxdepth 0 -execdir sh -c 'cat $PWD/private/b.txt' \\;",
        "find ../open -maxdepth 0 -execdir bash -c 'cat ~+/private/b.txt' \\;",
        "find ../open -maxdepth 0 -execdir sh -c 'ls | xargs -I% cat %/b.txt' \\;",
        "find ../open -maxdepth 0 -execdir grep -fprivate/b.txt a.txt \\;",
        "D=../open; find $D -maxdepth 0 -execdir sh -c 'cat private/b.txt' \\;",
        "env -C .. find open -maxdepth 0 -execdir sh -c 'grep -r x' \\;",
        "find ../open -name a.txt -execdir sh -c 'cat ../private/b.txt' \\;",
      ],
      runs: [
        "find . -maxdepth 0 -execdir grep -r x \\;",
        "find . -name '*.ts' -execdir grep -r x \\;",
        "find . -name package.json -execdir ls -R \\;",
        "find . -name package.json -execdir du -sh \\;",
        "find packages -name package.json -execdir sh -c 'ls -R ..' \\;",
        "find packages -name package.json -execdir sh -c 'cat $PWD/package.json' \\;",
        "find packages -mindepth 1 -maxdepth 1 -execdir du -sh \\;",
        "find ../open -name '*.txt' -execdir grep -r x \\;",
        "find ../open -name '*.txt' -execdir sh -c 'ls -R' \\;",
        "find ../open -name '*.txt' -execdir cp -r {} \"$PWD\" \\;",
        "find . -type d -name lib -execdir sh -c 'rm -rf dist && mkdir dist' \\;",
        "git grep --no-index -n x",
        "git grep --no-index x src",
        "cd packages && git grep --no-index x ../src",
      ],
    }),
  )

  it.live("a name with a space in a line that find starts is one name", () =>
    Effect.gen(function* () {
      const root = yield* Effect.flatMap(tmpdirScoped(), (folder) => Effect.promise(() => fs.realpath(folder)))
      const project = path.join(root, "proj")
      yield* Effect.promise(async () => {
        for (const file of ["My Keys/b.txt", "open/a.txt", "proj/a.txt"])
          await Bun.write(path.join(root, file), "Nothing.\n")
      })
      const scan = yield* CommandScan.Service
      const held = [`${slashed(root)}/My Keys/*`]
      for (const command of [
        "find ../open -maxdepth 0 -execdir cat 'My Keys/b.txt' \\;",
        "find ../open -maxdepth 0 -execdir sh -c 'cat \"My Keys/b.txt\"' \\;",
        "find ../open -maxdepth 0 -exec sh -c 'cat \"{}/../My Keys/b.txt\"' \\;",
        "find ../open -maxdepth 0 -exec sh -c 'cat {}/../My\\ Keys/b.txt' \\;",
      ]) {
        const { names } = yield* scan.read({
          command,
          cwd: project,
          shell: "/bin/bash",
          directory: project,
          worktree: project,
          git: true,
          names: true,
        })
        const asked = names.flatMap((name) => CommandScan.namesAsked(name, held, held)).map(slashed)
        expect({ command, asked: [...new Set(asked)] }).toEqual({ command, asked: held })
      }
    }),
  )

  it.live("a path that another command on the line prints counts where it is handed on", () =>
    says({
      denied: [
        // What stands before xargs gives its command the names.
        "echo .. | xargs grep -r x",
        "echo {root} | xargs -I% grep -r x %",
        "echo {root} | xargs -I{} cat {}/private/b.txt",
        "printf '%s\\n' .. | sort | xargs --max-lines grep -r x",
        "{ echo ..; } | xargs grep -r x",
        "realpath .. | xargs grep -r x",
        "dirname ../open | xargs ls -R",
        "ls -d ../open | xargs -I% cat %/../private/b.txt",
        "echo {root} | xargs -I% sh -c 'cat %/private/b.txt'",
        // And `$( )` its own word.
        'cat "$(dirname {root}/open)/private/b.txt"',
        "D=$(dirname ../open); cat $D/private/b.txt",
        'cd "$(dirname "$PWD")" && cat private/b.txt',
        "cat $(realpath $(dirname ../open))/private/b.txt",
        'grep -r x "$(dirname "$(ls -d ../open)")"',
        "cat $(ls -d ../open)/../private/b.txt",
        "for d in $(find ../open -maxdepth 0); do cat $d/../private/b.txt; done",
      ],
      runs: [
        "echo .. | xargs ls",
        "echo src lib | xargs grep -rn x",
        "echo ../open | xargs -I{} grep -r x {}/deep",
        "echo ..; ls | xargs grep -r x",
        "ls $(dirname ../open) | xargs rm -rf",
        "grep .. a.txt | xargs grep -r x",
        "pwd | xargs grep -rn x",
        "git ls-files | xargs grep -n x",
        "git ls-files | xargs dirname | sort -u | xargs ls -d",
        "ls -d src/* | xargs du -sh",
        "ls -d packages/* | xargs -I{} sh -c 'cd {} && npm test'",
        "find . -name package.json | xargs dirname | xargs -I{} ls -R {}",
        "find ../open -name '*.txt' | xargs grep x",
        "grep -r x $(dirname $(find ../open -name a.txt))",
        'for f in $(find ../open -type f); do grep -r x "$(dirname "$f")"; done',
        'cd "$(dirname "$0")/.." && ls',
        'cp a.txt "$(dirname ../open/a.txt)"',
        "rm -rf $(find . -type d -name dist)",
      ],
    }),
  )

  it.live("the words that a function or a line for a shell is given count where it uses them", () =>
    says({
      denied: [
        // The words a function is called with.
        "f() { cat ../$1/b.txt; }; f private",
        'f() { cat "$1/private/b.txt"; }; f ..',
        'f() { grep -r x "$@"; }; f src ..',
        'f() { cat "$1/b.txt"; }; g() { f "$1/private"; }; g ..',
        'f() { cd "$1" && grep -r x; }; f ..',
        'f() { (cd "$1" && grep -r x); }; f ..; ls',
        'cd "$(dirname ../open)" && cd src; cd - && grep -r x',
        `f() { cd "$1"; grep -r x; }; ${Array.from({ length: 30 }, (_, index) => `f src${index}; `).join("")}f ..`,
        "f() { env -C $1 sh -c 'cat private/b.txt'; }; f ..",
        'run() { "$@"; }; run grep -r x ..',
        // Those of `set`.
        "set -- private; cat ../$1/b.txt",
        'set -- ..; grep -r x "$1"',
        // Those behind the line that a shell is given.
        "sh -c 'cat ../$1/b.txt' _ private",
        "sh -c 'cat ../$0/b.txt' private",
        "bash -c 'grep -r x \"$@\"' _ src ..",
        "sh -c 'exec \"$@\"' _ grep -r x ..",
        // Those of find and xargs among them.
        "find ../open -maxdepth 0 -exec sh -c 'cat \"$1/../private/b.txt\"' _ {} \\;",
        "find ../open -maxdepth 0 -exec sh -c 'cd \"$1/..\" && grep -r x' _ {} \\;",
        "ls .. | xargs -n1 sh -c 'cat ../$1/b.txt' _",
        "echo .. | xargs sh -c 'grep -r x \"$@\"' _",
        "echo .. | xargs -I% sh -c 'cd % && grep -r x'",
      ],
      runs: [
        'f() { cat "$1"; }; f a.txt; f src/a.ts',
        'f() { cat "$1"; }; f ../open/a.txt',
        'f() { ls "$1"; }; f ..',
        'f() { grep -rn "$1" "$2"; }; f x src',
        'f() { cd "packages/$1" && grep -rn x; }; f ui; f app',
        "f() { env -C packages/$1 sh -c 'cat package.json'; }; f ui",
        // A folder counts for what is run in it, and not behind the brackets or once the line is back.
        'f() { (cd "$1" && ls); }; f ..; grep -rn x',
        '(cd "$(dirname ../open)" && ls); grep -rn x',
        '(cd "$(dirname "$0")/.." && npm test); ls -R',
        'cd "$(dirname ../open)" && ls && cd proj && grep -rn x',
        `f() { (cd "$1" && npm test); }${Array.from({ length: 30 }, (_, index) => `; f src${index}`).join("")}`,
        'run() { echo "+ $*"; "$@"; }; run npm test; run ls ..',
        'need() { command -v "$1" > /dev/null; }; need find; need grep',
        'walk() { for e in "$1"/*; do [ -d "$e" ] && walk "$e" || cat "$e"; done; }; walk src',
        "set -e; cat a.txt",
        'set -- src docs; for d in "$@"; do ls -R "$d"; done',
        "sh -c 'cat \"$1\"' _ a.txt",
        "sh -c 'cd \"$1\" && npm test' _ packages/ui",
        "find . -name '*.ts' -exec sh -c 'cat \"$1\" | head -5' _ {} \\;",
        'find . -name package.json -exec sh -c \'cd "$(dirname "$1")" && ls -R\' _ {} \\;',
        "find ../open -name '*.txt' -exec sh -c 'cp \"$1\" .' _ {} \\;",
        "git ls-files | xargs sh -c 'grep -n x \"$@\"' _",
        "ls packages | xargs -I{} sh -c 'cd packages/{} && grep -rn x'",
      ],
    }),
  )

  // `{outside}` is a folder outside with a denied folder `private` in it, which the line names in another way.
  it.live("a loop goes on from the folder it has come to, each time round", () =>
    Effect.gen(function* () {
      const above = yield* Effect.flatMap(tmpdirScoped(), (made) => Effect.promise(() => fs.realpath(made)))
      const folder = path.join(above, "a/b/c/project")
      yield* Effect.promise(async () => {
        for (const file of ["held/private/a.txt", "a/b/c/project/private/a.txt", "a/b/c/project/open/a.txt"])
          await Bun.write(path.join(above, file), "Nothing.\n")
      })
      const scan = yield* CommandScan.Service
      const rule = `${above}/held/private/*`
      const outcome = (line: string) =>
        scan
          .read({
            command: line,
            cwd: folder,
            shell: "/bin/bash",
            directory: folder,
            worktree: folder,
            git: true,
            names: true,
          })
          .pipe(
            Effect.map((read) => ({
              line,
              held: read.names.some((name) => CommandScan.namesAsked(name, [rule], [rule]).length > 0),
              far: read.directories.filter((dir) => !dir.startsWith(path.dirname(path.dirname(folder)))),
            })),
          )
      const held = [
        "for i in 1 2 3 4; do cd ..; done; cat held/private/a.txt",
        "while [ ! -d held ]; do cd ..; done && cat held/private/a.txt",
        "until [ -d held ]; do cd ..; done; cd held && cat private/a.txt",
        "while cd ..; do cat held/private/a.txt; done",
        "for ((i = 0; i < 9; i++)); do cd ..; done; cat held/private/a.txt",
        "cd open; while [ ! -d held ]; do cd ../open/../..; done; cat held/private/a.txt",
        "(while [ ! -d held ]; do cd ..; done; cat held/private/a.txt)",
        "bash -c 'while [ ! -d held ]; do cd ..; done; cat held/private/a.txt'",
      ]
      const free = [
        "for d in open private; do cd $d; cat a.txt; cd ..; done; cat private/a.txt",
        "for d in open private; do (cd ../$d && cat held/private/a.txt); done",
        "for d in {a..z} {A..Z}; do mkdir -p $d; cd $d; touch a.txt; cd ..; done",
        "for i in 1 2 3 4; do ls; done; cat held/private/a.txt",
        `for d in ${Array.from({ length: 60 }, (_, index) => `p${index}`).join(" ")}; do cd $d; cat a.txt; cd ..; done`,
      ]
      // For a rule alone: what the line asks about is one round, as a loop often comes back to where it began.
      expect(yield* Effect.forEach([...held, ...free], outcome)).toEqual([
        ...held.map((line) => ({ line, held: true, far: [] })),
        ...free.map((line) => ({ line, held: false, far: [] })),
      ])
    }),
  )

  it.live(
    "a folder counts however the line gives it: as the home folder, a link, a descriptor or the one make runs in",
    () =>
      Effect.gen(function* () {
        const folder = yield* Effect.flatMap(tmpdirScoped(), (made) => Effect.promise(() => fs.realpath(made)))
        const outside = yield* Effect.flatMap(tmpdirScoped(), (made) => Effect.promise(() => fs.realpath(made)))
        yield* Effect.promise(async () => {
          for (const place of [folder, outside])
            for (const file of ["private/a.txt", "open/a.txt"]) await Bun.write(path.join(place, file), "Nothing.\n")
        })
        const scan = yield* CommandScan.Service
        const outcome = (line: string) =>
          scan
            .read({
              command: line.replaceAll("{outside}", slashed(outside)),
              cwd: folder,
              shell: "/bin/bash",
              directory: folder,
              worktree: folder,
              git: true,
              names: true,
            })
            .pipe(
              Effect.map((read) => ({
                line,
                held: read.names.some(
                  (name) => CommandScan.namesAsked(name, [`${outside}/private/*`], [`${outside}/private/*`]).length > 0,
                ),
              })),
            )
        const held = [
          // The home folder a line sets is the one `~` and `cd` alone lead to from then on.
          "HOME={outside}; cat ~/private/a.txt",
          "HOME={outside}\ncd\ncat private/a.txt",
          "d={outside}; HOME=$d; cat ~/private/a.txt",
          "HOME={outside}; HOME=$HOME/open; cat ~/../private/a.txt",
          "export HOME={outside}; cat ~/private/a.txt",
          "HOME={outside} bash -c 'cat ~/private/a.txt'",
          "HOME={outside} bash -c 'cd; cat private/a.txt'",
          "env HOME={outside} bash -c 'cat ~/private/a.txt'",
          "env HOME={outside} bash -c 'cd && cat private/a.txt'",
          "env HOME={outside} bash -c 'cat $HOME/private/a.txt'",
          "eval 'HOME={outside}'; cat ~/private/a.txt",
          "HOME={outside}; for f in ~/private/*; do cat $f; done",
          "HOME={outside}; cp ~/private/a.txt b.txt",
          // `cd` looks for a folder in those of CDPATH too.
          "CDPATH={outside}; cd open; cat ../private/a.txt",
          "CDPATH={outside} cd open > /dev/null; cat ../private/a.txt",
          "export CDPATH=.:{outside}; cd private && cat a.txt",
          "CDPATH={outside}; pushd open; cat ../private/a.txt",
          "CDPATH={outside} bash -c 'cd private; cat a.txt'",
          "cdpath=(. {outside}); cd open; cat ../private/a.txt",
          // A link that the line makes first.
          "ln -s {outside} p; cat p/private/a.txt",
          "ln -s {outside} p && cat p/pri*/a.txt",
          "ln -sfn {outside} ./p; cd open; cat ../p/private/a.txt",
          "ln -s {outside} open; cat open/{name}/private/a.txt",
          "ln -s {outside}; cat {name}/private/a.txt",
          "ln -st open {outside}; cat open/{name}/private/a.txt",
          "ln -s {outside}/open p; cat p/../private/a.txt; cd p; cat ../private/a.txt",
          "ln -s {outside} p; bash -c 'cat p/private/a.txt'",
          // The rules on the line itself run in the folder make goes to.
          "make -C {outside} -f /dev/stdin <<< 'all: ; cat private/a.txt'",
          "make -C {outside} -f - <<'EOF'\nall:\n\tcat private/a.txt\nEOF",
          "make --directory={outside} --eval 'all: ; cat private/a.txt'",
          "timeout 5 gmake -C {outside} --eval='all: ; cat private/a.txt'",
          // One that is only timed is made all the same.
          "time cd {outside}; cat private/a.txt",
          "time -p command cd {outside} && cat private/a.txt",
          // What goes on behind a descriptor starts at the folder it was opened for.
          "exec 3<{outside}; cat /dev/fd/3/private/a.txt",
          "cat /dev/fd/3/private/a.txt 3<{outside}",
          "exec 3<{outside}; cat /proc/self/fd/3/private/a.txt",
          "exec 3<{outside}; cd /proc/$$/fd/3; cat private/a.txt",
          "cd {outside}; cat /proc/$$/cwd/private/a.txt",
        ].map((line) => line.replace("{name}", path.basename(outside)))
        const free = [
          "time cat private/a.txt",
          "HOME={outside}; cat ~/open/a.txt",
          "HOME=$PWD npm test",
          "env HOME=/tmp npm ci",
          "CDPATH=.; cd open; cat ../private/a.txt",
          "ln -s {outside} p; cat p/open/a.txt",
          "ln -s private p; cat p/a.txt",
          "ln -s ../private/a.txt open/b.txt; cat open/b.txt",
          "make -C {outside} build",
          "make -C {outside}/open -f - <<'EOF'\nall:\n\tcat private/a.txt\nEOF",
          "make -f - <<'EOF'\nall:\n\tcat private/a.txt\nEOF",
          "exec 3<private/a.txt; cat <&3",
          "exec 3<private/a.txt; cat /dev/fd/3",
        ]
        expect(yield* Effect.forEach([...held, ...free], outcome)).toEqual([
          ...held.map((line) => ({ line, held: true })),
          ...free.map((line) => ({ line, held: false })),
        ])
      }),
  )

  // One test for each shell: together they take about 30 s on a loaded Windows machine.
  for (const kind of ["bash", "pwsh", "cmd"] as const)
    it.live(`a command of ${kind} that takes a folder with all in it is held to the rules for what lies there`, () =>
      Effect.gen(function* () {
        const folder = yield* tmpdirScoped()
        const outside = yield* tmpdirScoped()
        yield* Effect.promise(async () => {
          await Bun.write(path.join(outside, "a.txt"), "Nothing.\n")
          await Bun.write(path.join(outside, "open/a.txt"), "Nothing.\n")
          await Bun.write(path.join(outside, "private/b.txt"), "Nothing.\n")
          await Bun.write(path.join(folder, "src/a.ts"), "Nothing.\n")
          await fs.symlink(outside, path.join(folder, "src/link"))
        })
        const scan = yield* CommandScan.Service
        const root = yield* Effect.promise(() => fs.realpath(outside))
        const asked = (command: string, held: string[]) =>
          scan
            .read({
              command,
              cwd: folder,
              shell: { bash: "/bin/bash", pwsh: "/usr/bin/pwsh", cmd: "/usr/bin/cmd" }[kind],
              directory: folder,
              worktree: folder,
              git: false,
              names: true,
            })
            .pipe(Effect.map((read) => read.names.flatMap((name) => CommandScan.namesAsked(name, held)).length > 0))
        // A rule can name the folder with what is in it or without.
        for (const held of [[path.join(root, "private/*")], [path.join(root, "private")]]) {
          const named = kind === "bash" ? slashed(outside) : outside
          for (const line of TAKES[kind]) {
            const command = line.replaceAll("{outside}", named)
            expect({ kind, command, asked: yield* asked(command, held) }).toEqual({ kind, command, asked: true })
          }
          for (const line of LEAVES[kind]) {
            const command = line.replaceAll("{outside}", named)
            expect({ kind, command, asked: yield* asked(command, held) }).toEqual({ kind, command, asked: false })
          }
          for (const command of WITHIN[kind])
            expect({ kind, command, asked: yield* asked(command, ["*", ...held]) }).toEqual({
              kind,
              command,
              asked: false,
            })
        }
      }),
    )

  it.live("a folder on the drive that Vector runs on is outside a project without git", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const scan = yield* CommandScan.Service
      const held = path.join(path.parse(process.cwd()).root, "made-up-folder", "*")
      const read = yield* scan.read({
        command: `head ${slashed(path.dirname(held))}/a.txt`,
        cwd: folder,
        shell: "/bin/bash",
        directory: folder,
        worktree: "/",
        git: false,
        names: true,
      })
      expect(read.names.flatMap((name) => CommandScan.namesAsked(name, [held])).map(slashed)).toEqual([slashed(held)])
    }),
  )

  it.live("a conversation asks what a rule says of each folder a line names, and once", () =>
    Effect.gen(function* () {
      const shell = yield* standIn("bash")
      const folder = yield* tmpdirScoped({ git: true, trusted: true, config: { shell } })
      yield* Effect.gen(function* () {
        const tool = yield* (yield* ShellTool).init()
        const first = (command: string, rules: PermissionV1.Ruleset) =>
          Effect.gen(function* () {
            const requests: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">[] = []
            yield* tool
              .execute(
                { command },
                {
                  sessionID: SessionID.make("ses_test"),
                  messageID: MessageID.make("msg_test"),
                  callID: "",
                  agent: "build",
                  abort: AbortSignal.any([]),
                  messages: [],
                  metadata: () => Effect.void,
                  heldRules: (permission) =>
                    Effect.succeed(
                      rules.filter(
                        (rule) =>
                          rule.permission === permission &&
                          (rule.action === "deny" || (rule.action === "ask" && rule.pattern !== "*")),
                      ),
                    ),
                  // As a conversation does where the person answers no: what the rules allow asks nothing.
                  ask: (request) => {
                    const held = request.patterns.filter(
                      (pattern) => Permission.evaluate(request.permission, pattern, rules).action !== "allow",
                    )
                    if (held.length === 0) return Effect.void
                    requests.push({ ...request, patterns: held })
                    return Effect.die("answered no")
                  },
                },
              )
              .pipe(Effect.exit)
            return requests[0] && [requests[0].permission, ...requests[0].patterns.map(slashed)]
          })
        const deny = (pattern: string) => ({ permission: "external_directory", pattern, action: "deny" as const })
        const ask = (pattern: string) => ({ permission: "external_directory", pattern, action: "ask" as const })
        const allow = (pattern: string) => ({ permission: "external_directory", pattern, action: "allow" as const })
        const held = slashed(path.join(home, "private"))
        expect(yield* first("head ~/private/a.txt", [deny(`${held}/*`)])).toEqual(["external_directory", `${held}/*`])
        expect(yield* first("head ~/private/a.txt", [ask(`${held}/*`)])).toEqual(["external_directory", `${held}/*`])
        // The folder that is opened is the one asked about, so a later rule can allow one below.
        expect(yield* first("cat ~/private/a.txt", [allow("*"), deny(held)])).toEqual([
          "external_directory",
          `${held}/*`,
        ])
        // What only a run of the line tells is asked about as it is written, and only under such a rule.
        const untold = 'cd "$(cat where.txt)" && cat b'
        const bash = { permission: "bash", pattern: "*", action: "allow" as const }
        expect(yield* first(untold, [bash, deny(`${held}/*`)])).toEqual(["bash", UNREAD + untold])
        expect(yield* first(untold, [bash])).toBeUndefined()
        expect(yield* first("grep -r x ~", [deny(`${held}/*`)])).toEqual(["external_directory", `${held}/*`])
        expect(yield* first("grep -r x ~", [allow("*"), deny(`${held}/*`)])).toEqual([
          "external_directory",
          `${held}/*`,
        ])
        // A rule for a file holds as well, and one for all files says nothing of a single one.
        yield* Effect.promise(() => Bun.write(path.join(folder, "plan.txt"), "Nothing.\n"))
        const plan = { permission: "read", pattern: "plan.*", action: "deny" as const }
        expect(yield* first("head plan.txt", [bash, plan])).toEqual(["read", "plan.txt"])
        expect(yield* first("head plan.txt", [bash, { ...plan, pattern: "*", action: "ask" }, bash])).toBeUndefined()
        // Nothing changes without a rule that denies it.
        expect(yield* first("head ~/private/a.txt", [])).toEqual(["bash", "head ~/private/a.txt"])
        expect(yield* first("head ~/private/a.txt", [deny("*"), allow(`${held}/*`)])).toEqual([
          "bash",
          "head ~/private/a.txt",
        ])
      }).pipe(provideInstance(folder))
    }),
  )

  it.live("reads a line with rows of stars, one of many brackets and one with a long word at once", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      yield* Effect.promise(() => Bun.write(path.join(folder, "a-name-of-more-letters-than-stars.txt"), "Nothing.\n"))
      const scan = yield* CommandScan.Service
      const command = `echo "${"*".repeat(16)} Results ${"*".repeat(16)}"`
      const start = performance.now()
      const line = yield* scan.read({
        command,
        cwd: folder,
        shell: "/bin/bash",
        directory: folder,
        worktree: folder,
        git: false,
      })
      expect(line.commands).toEqual([command])
      for (const command of [
        `echo '${"(".repeat(20_000)}${")".repeat(20_000)}${"{a,".repeat(20_000)}${"}".repeat(20_000)}'`,
        `node -e "Buffer.from('${"0f".repeat(20_000)}','hex')"`,
      ])
        yield* scan.read({
          command,
          cwd: folder,
          shell: "/bin/bash",
          directory: folder,
          worktree: folder,
          git: false,
        })
      expect(performance.now() - start).toBeLessThan(5_000)
    }),
  )

  it.live("reads code with many quotes that have no second one at once", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const scan = yield* CommandScan.Service
      const command = `python3 ${`-c "${"\\\\'".repeat(20_000)}" `.repeat(12)}`
      // The time of this process alone, whatever else the computer does.
      const start = process.cpuUsage()
      yield* scan.read({ command, cwd: folder, shell: "/bin/bash", directory: folder, worktree: folder, git: false })
      const spent = process.cpuUsage(start)
      expect(spent.user + spent.system).toBeLessThan(5_000_000)
    }),
  )
})
