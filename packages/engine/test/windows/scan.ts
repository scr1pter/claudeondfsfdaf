// The scan of a command line on an emulated Windows, in a process of its own (see as-windows.test.ts).
import { expect, test } from "bun:test"
import { Effect } from "effect"
import { asWindows, away, compared, files, looked, programs } from "../../../core/test/lib/as-windows"

const project = "C:\\work\\project"
process.env.LOCALAPPDATA = "C:\\Users\\me\\AppData\\Local"
process.env.SHARE = "\\\\srv\\share"
asWindows({
  cwd: project,
  files: [
    `${project}\\src\\a.ts`,
    `${project}\\src\\locked\\a.ts`,
    "C:\\work\\other\\b.txt",
    "C:\\work\\other\\keys\\a.txt",
    "C:\\Program Files\\Git\\bin\\bash.exe",
    "C:\\Users\\me\\a.txt",
    "C:\\Users\\me\\AppData\\Local\\x\\token",
  ],
  links: {
    [`${project}\\kept`]: `${project}\\src\\locked`,
    [`${project}\\out`]: "C:\\work\\other",
    "C:\\way": "C:\\work",
    "Z:\\": project,
    "C:\\Users\\me\\AppData\\Local\\Temp\\way": "\\\\srv\\share",
  },
})

const { LayerNode } = await import("@vectordevai/core/effect/layer-node")
const { FSUtil } = await import("@vectordevai/core/fs-util")
const { CrossSpawnSpawner } = await import("@vectordevai/core/cross-spawn-spawner")
const { CommandScan } = await import("@vectordevai/core/tool/command-scan")
const { EngineCommandScan } = await import("../../src/tool/shell/command-scan")
const layer = LayerNode.compile(EngineCommandScan.node, [
  [CrossSpawnSpawner.node, programs],
  [FSUtil.node, files],
])

const SHELLS = {
  bash: "C:\\Program Files\\Git\\bin\\bash.exe",
  pwsh: "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
  powershell: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  cmd: "C:\\Windows\\System32\\cmd.exe",
}

// What a line does, and that nothing was looked for on another computer.
const scanned = (kind: keyof typeof SHELLS, command: string) =>
  Effect.gen(function* () {
    looked.length = 0
    const scan = yield* CommandScan.Service
    const line = yield* scan.read({
      command,
      cwd: project,
      shell: SHELLS[kind],
      directory: project,
      worktree: project,
      git: true,
      names: true,
    })
    expect({ command, away: away() }).toEqual({ command, away: [] })
    return line
  }).pipe(Effect.provide(layer), Effect.runPromise)

// What a rule that denies `held` says to it.
const read = async (kind: keyof typeof SHELLS, command: string, held: string) => {
  const line = await scanned(kind, command)
  return {
    command,
    asked: line.names.some((name) => CommandScan.namesAsked(name, [held], [held]).length > 0),
    unread: line.unread !== undefined,
  }
}

const PRIVATE = "//srv/share/private/*"

test("a long line looks each name up once, and compares each two paths once", async () => {
  const line = Array.from({ length: 100 }, (_, i) => `cd a${i} && cat ../b${i}/c.txt`).join("\n")
  for (const kind of ["bash", "pwsh"] as const) {
    compared.length = 0
    await scanned(kind, line)
    expect(looked.length).toBeGreaterThan(100)
    for (const all of [looked, compared]) expect(all.length - new Set(all).size).toBeLessThan(50)
  }
})

test("a rule about a folder on another computer holds however Git Bash is given its path", async () => {
  for (const command of [
    "cat //srv/share/private/a.txt",
    "cat //srv/other/../share/private/a.txt",
    "cat //srv/share/../share/private/a.txt",
    "cat //srv/./share/private/a.txt",
    "cat //./srv/share/private/a.txt",
    "cat '/\\srv/share/private/a.txt'",
    "rm -rf //srv/other/../share/private",
    "echo x > //srv/other/../share/private/a.txt",
    "cat $SHARE/../share/private/a.txt",
    "cd //srv/other && cat ../share/private/a.txt",
    "cd //srv && cat share/private/a.txt",
    "cd //srv && rm -rf share/private",
    "cd //srv && cd share && cat private/a.txt",
    "cd //srv && cat */private/a.txt",
    "ls -R //srv",
  ])
    expect(await read("bash", command, PRIVATE)).toEqual({ command, asked: true, unread: false })
  for (const command of [
    "cat //srv/share/open/a.txt",
    "cat //srv/share/private/../open/a.txt",
    "cd //srv/share/private/.. && cat open/a.txt",
    "cat /srv/share/private/a.txt",
    "cat ///srv/share/private/a.txt",
    "cat ../../Users/me/a.txt",
  ])
    expect(await read("bash", command, PRIVATE)).toEqual({ command, asked: false, unread: false })
})

test("a rule about a folder on another computer holds for what a line hands on, and the folders a starter goes to", async () => {
  for (const command of [
    "env -C //srv/share cat private/a.txt",
    "env -C //srv sh -c 'cat share/private/a.txt'",
    "sudo -D //srv/share env -C private cat a.txt",
    "find //srv/share/private -maxdepth 0 -type d -execdir cat private/a.txt ';'",
    "find //srv/share/open -type d -exec cat {}/../private/a.txt ';'",
    "find //srv/share -type f -execdir cat ../private/a.txt ';'",
    "find //srv/share/private -type f | xargs cat",
    "echo //srv/share/private/a.txt | xargs cat",
    "sh -c 'cat \"$1\"' x //srv/share/private/a.txt",
    "show() { cat $1/a.txt; }; show //srv/share/private",
    'cd "$(dirname //srv/share/private/a.txt)" && cat a.txt',
    "set -- //srv/share/private; cat $1/a.txt",
  ])
    expect(await read("bash", command, PRIVATE)).toEqual({ command, asked: true, unread: false })
  for (const command of [
    "env -C //srv/share cat open/a.txt",
    "find //srv/share/open -type f -execdir cat a.txt ';'",
    "echo //srv/share/open/a.txt | xargs cat",
    "sh -c 'cat \"$1\"' x //srv/share/open/a.txt",
  ])
    expect(await read("bash", command, PRIVATE)).toEqual({ command, asked: false, unread: false })
})

test("a rule holds behind a link the line makes, in the home folder it sets, where cd looks and for what a loop does again", async () => {
  const keys = "C:/work/other/keys/*"
  for (const [command, held] of [
    ["ln -s //srv/share way; cat way/private/a.txt", PRIVATE],
    ["ln -s //srv/share way && cat WAY/private/a.txt", PRIVATE],
    ["ln -s //srv/share /c/way/there; cat C:/way/there/private/a.txt", PRIVATE],
    ["cd //srv/share && ln -s . way && cat way/private/a.txt", PRIVATE],
    ["HOME=//srv/share; cat ~/private/a.txt", PRIVATE],
    ["env HOME=//srv/share bash -c 'cd && cat private/a.txt'", PRIVATE],
    ["exec 3<//srv/share; cat /dev/fd/3/private/a.txt", PRIVATE],
    ["make -C //srv/share --eval 'all: ; cat private/a.txt'", PRIVATE],
    ["CDPATH=//srv/share; cd private && cat a.txt", PRIVATE],
    ["CDPATH=/c/work/other://srv/share; cd private && cat a.txt", PRIVATE],
    ["cd //srv && for name in share private; do cd $name; cat a.txt; done", PRIVATE],
    ["ln -s /c/work/other way; cat way/keys/a.txt", keys],
    ["ln -s C:/work/other C:/way/there; cat /c/way/there/keys/a.txt", keys],
    ["ln -s ../other way; cat Way/k*/a.txt", keys],
    ["CDPATH=/c/work/other; cd keys && cat a.txt", keys],
    ["CDPATH='C:\\work\\other;D:\\x'; cd keys && cat a.txt", keys],
    ["CDPATH=/d/x:/c/work/other; cd keys && cat a.txt", keys],
  ] as const) {
    const line = await read("bash", command, held)
    expect({ command, asked: line.asked }).toEqual({ command, asked: true })
  }
  for (const [command, held] of [
    ["ln -s //srv/share way; cat way/open/a.txt", PRIVATE],
    ["ln -s /c/work/other way; cat way/b.txt", keys],
    ["CDPATH=/c/work; cd other && cat b.txt", keys],
    ["for name in src; do cd $name; cat a.ts; cd ..; done", keys],
  ] as const)
    expect(await read("bash", command, held)).toEqual({ command, asked: false, unread: false })
  // The folders of the environment, as Windows or as Git Bash writes them.
  for (const [folders, held] of [
    ["C:\\work\\other;D:\\x", keys],
    ["D:\\x;C:/work/other", keys],
    ["/d/x:/c/work/other", keys],
    ["D:\\x;\\\\srv\\share\\private", PRIVATE],
  ] as const) {
    process.env.CDPATH = folders
    const line = await read("bash", "cd keys && cat a.txt", held)
    delete process.env.CDPATH
    expect({ folders, asked: line.asked }).toEqual({ folders, asked: true })
  }
})

test("no program is asked where a word lies that starts with two slashes of either kind", async () => {
  for (const command of [
    "cat '/\\srv/share/private/a.txt'",
    "sed -E '/\\d+/d' src/a.ts",
    "sed -i '/\\bfoo/d' src/a.ts",
    "grep -E '/\\w+/x' src/a.ts",
    "rg '/\\w+/\\d+' src",
    "cat ///srv/x",
    "cat //?/C:/x",
    "ls //",
  ]) {
    await read("bash", command, PRIVATE)
    expect(looked.filter((item) => /^cygpath [\\/]{2}/.test(item))).toEqual([])
  }
  // One slash is a place of Git's own, and a link there may lead to another computer.
  await read("bash", "cat /usr/share/x.txt", PRIVATE)
  expect(looked).toContain("cygpath /usr")
  for (const command of [
    "cat /tmp/way/private/a.txt",
    "cat /tmp/x/../way/private/a.txt",
    "cat /tmp/way/open/../private/a.txt",
  ]) {
    expect(await read("bash", command, PRIVATE)).toEqual({ command, asked: true, unread: false })
    expect(looked.filter((item) => /^cygpath .*way/.test(item))).toEqual([])
  }
  expect(await read("bash", "cat /tmp/way/open/a.txt", PRIVATE)).toMatchObject({ asked: false })
})

test("a rule about every folder outside holds a computer, not what can be none", async () => {
  for (const command of [
    "git log --format=//%h",
    "docker run -v //c/work/project:/app img",
    "docker run -v //var/run/docker.sock:/var/run/docker.sock img",
    "findstr //S //I foo *.ts",
    "xcopy src bin //E",
    "robocopy src bin //E",
    "tree //F",
    "msbuild a.sln //p:Configuration=Release",
    'git commit -m "//x fix"',
    'node -e "// hello"',
    'gh pr create --title "// a"',
    "npm config set registry //registry.npmjs.org/",
    "find src -name a.ts -exec cat {} \\;",
    "find src -name a.ts -execdir sh -c 'ls -R ..' \\;",
    "echo a \\; ls src",
  ])
    expect(await read("bash", command, "*")).toEqual({ command, asked: false, unread: false })
  for (const command of [
    "cat //srv/share/a.txt",
    "cat //srv@SSL/share/a.txt",
    "cat //büro/share/a.txt",
    "cat //10.0.0.1/c\\$/a.txt",
    "cp src/a.ts //srv/share",
    "ls //srv",
    "tar -C //srv",
    "diff -r //srv src",
    "findstr foo //srv/share/a.txt",
    "robocopy src //srv/share/x //E",
    'cmd //c "dir //srv/share"',
    "ls '\\'",
  ])
    expect(await read("bash", command, "*")).toEqual({ command, asked: true, unread: false })
})

test("what find starts is held to the folders it goes through, not to all that lies on the drive", async () => {
  const beside = "C:/work/private/*"
  for (const command of [
    "find src -name a.ts -execdir sh -c 'ls -R ..' \\;",
    "find src -name a.ts -exec cat {}/../a.ts \\;",
  ])
    expect(await read("bash", command, beside)).toEqual({ command, asked: false, unread: false })
  for (const command of [
    "find src -name a.ts -execdir sh -c 'ls -R ../..' \\;",
    "find src -type d -exec ls -R {}/../.. \\;",
  ])
    expect(await read("bash", command, beside)).toEqual({ command, asked: true, unread: false })
})

test("each name of a PowerShell list is held on another computer as on this one", async () => {
  for (const command of [
    "Get-Content 'src\\a.ts','\\\\srv\\share\\private\\a.txt'",
    "gc ('src\\a.ts', '\\\\srv\\share\\private\\a.txt')",
    "Copy-Item -Path 'src\\a.ts','\\\\srv\\share\\private\\a.txt' -Destination src",
    "Remove-Item @('src\\a.ts','//srv/share/private/a.txt')",
  ])
    expect(await read("pwsh", command, PRIVATE)).toEqual({ command, asked: true, unread: false })
  for (const command of ["Get-Content 'src\\a.ts','\\\\srv\\share\\open\\a.txt'", "gc ('src\\a.ts', 'src\\b.ts')"])
    expect(await read("pwsh", command, PRIVATE)).toEqual({ command, asked: false, unread: false })
})

test("a file behind a link counts by the name the line gives it and by the one it has", async () => {
  const kept = ["kept\\a.ts", "src\\locked\\a.ts"]
  for (const [kind, command, writes, directories = []] of [
    ["bash", "echo x > src/locked/a.ts", ["src\\locked\\a.ts"]],
    ["bash", "echo x > SRC/Locked/A.ts", ["src\\locked\\a.ts"]],
    ["bash", "echo x > kept/a.ts", kept],
    ["bash", "echo x > KEPT/A.ts", ["KEPT\\a.ts", "src\\locked\\a.ts"]],
    ["bash", "cd kept && echo x > a.ts", kept],
    ["bash", "echo x > kept/new.ts", ["kept\\new.ts", "src\\locked\\new.ts"]],
    ["bash", "cp src/a.ts kept", kept],
    ["bash", "echo x > /c/way/project/kept/a.ts", kept],
    ["bash", "echo x > z:/kept/a.ts", kept],
    ["bash", "echo x > c:/way/project/src/a.ts", ["src\\a.ts"]],
    ["pwsh", "Copy-Item src\\a.ts kept", kept],
    ["pwsh", "Set-Location Z:\\; Get-Date > kept\\a.ts", kept],
    ["cmd", "copy src\\a.ts C:\\way\\project\\kept", kept],
    // Behind a link out of the project as well.
    ["bash", "echo x > out/b.txt", ["..\\other\\b.txt", "out\\b.txt"], ["C:\\work\\other"]],
    ["bash", "cd out && echo x > a.txt", ["..\\other\\a.txt", "out\\a.txt"], ["C:\\work\\other"]],
    ["bash", "cp src/a.ts out", ["..\\other\\a.ts", "out\\a.ts"], ["C:\\work\\other"]],
  ] as const) {
    const line = await scanned(kind, command)
    expect({ command, writes: line.writes.toSorted(), directories: line.directories }).toEqual({
      command,
      writes: writes.toSorted(),
      directories,
    })
  }
  // A rule that names the folder by its other name holds, and one behind a link out of the project by both.
  for (const [command, held] of [
    ["echo x > /c/way/project/src/a.ts", "C:/way/project/src/*"],
    ["cat z:/src/a.ts", "Z:/src/*"],
    ["cd /c/way/project/src && cat a.ts", "C:/way/project/src/*"],
    ["cat out/b.txt", "C:/work/other/*"],
    ["cat /c/way/other/b.txt", "C:/way/other/*"],
    ["cat /c/way/other/b.txt", "C:/work/other/*"],
  ] as const)
    expect(await read("bash", command, held)).toEqual({ command, asked: true, unread: false })
  for (const command of ["cat src/a.ts", "cat z:/src/a.ts", "echo x > /c/way/project/src/a.ts"])
    expect(await read("bash", command, "C:/work/other/*")).toEqual({ command, asked: false, unread: false })
})

test("a word of cmd is read with its variables filled in, and one that only a run tells is not known", async () => {
  for (const [command, held] of [
    ["type %SHARE%\\private\\a.txt", PRIVATE],
    ["type %LOCALAPPDATA%\\x\\token", "C:/Users/me/AppData/Local/x/*"],
    ["type %localappdata%\\x\\token", "*"],
    ["echo x > %LOCALAPPDATA%\\x\\token", "C:/Users/me/AppData/Local/x/*"],
    ["cd /d %LOCALAPPDATA% && type x\\token", "C:/Users/me/AppData/Local/x/*"],
  ] as const)
    expect(await read("cmd", command, held)).toEqual({ command, asked: true, unread: false })
  for (const command of [
    "type %LOCALAPPDATA:~0,8%\\x",
    "type %NOT_SET%\\x",
    "type !NAME!\\x",
    "set LOCALAPPDATA=src&& type %LOCALAPPDATA%\\a.ts",
  ])
    expect(await read("cmd", command, PRIVATE)).toEqual({ command, asked: false, unread: true })
  for (const command of [
    "type %CD%\\src\\a.ts",
    "echo %DATE%",
    "echo 100% done & type src\\a.ts",
    "npm run build",
    "set NODE_ENV=production&& npm run build",
    'git commit -m "wow! great! fix"',
  ])
    expect(await read("cmd", command, "*")).toEqual({ command, asked: false, unread: false })
})

test("a secret on another computer is asked about also where a line only leaves it out, looks for its name or tells it", async () => {
  const asks = async (kind: keyof typeof SHELLS, command: string) => {
    const { reads } = await scanned(kind, command)
    return { kind, command, asks: reads.some((file) => file.endsWith(".env")) }
  }
  const all = [
    "grep -rn x --exclude=//srv/share/.env .",
    "git commit -m '//srv/share/.env'",
    "git commit -m '\\\\srv\\share\\.env'",
    "git commit -m 'reads //srv/share/.env'",
  ]
  const way = "C:/Users/me/AppData/Local/Temp/way"
  const lines = {
    bash: [
      ...all,
      "ls -a | grep -v //srv/share/.env",
      "ls -a | grep -v '\\\\srv\\share\\.env'",
      "grep -rn --exclude //srv/share/.env x .",
      "grep -rn file://srv/share/.env src",
      "find . -name //srv/share/.env",
      "find . -not -path //srv/share/.env",
      "git ls-files //srv/share/.env",
      "git log --grep=//srv/share/.env",
      "git tag -a v1 -m 'reads //srv/share/.env'",
      "gh pr create -t a -b //srv/share/.env",
      "rg x -g '!//srv/share/.env'",
      "tree -I //srv/share/.env",
      "zip -r a.zip . -x //srv/share/.env",
      "echo //srv/share/.env",
      // Behind a link, and in a folder that the line goes to.
      `git commit -m 'reads ${way}/.env'`,
      `git ls-files ${way}/.env`,
      "ls -a | grep -v /tmp/way/.env",
      `cd ${way} && git ls-files .env`,
      `cd ${way} && ls -a | grep -v .env`,
      "cd //srv/share && find . -name .env",
      "find //srv/share -name .env",
    ],
    pwsh: [...all, "ls | Select-String -NotMatch \\\\srv\\share\\.env", "ls -Exclude \\\\srv\\share\\.env"],
    powershell: [...all, "ls | Select-String -NotMatch \\\\srv\\share\\.env", "ls -Exclude \\\\srv\\share\\.env"],
    cmd: [
      "grep -rn x --exclude=//srv/share/.env .",
      'git commit -m "//srv/share/.env"',
      'git commit -m "reads \\\\srv\\share\\.env"',
      "dir | findstr /v \\\\srv\\share\\.env",
    ],
  }
  for (const kind of ["bash", "pwsh", "powershell", "cmd"] as const)
    for (const command of lines[kind]) expect(await asks(kind, command)).toEqual({ kind, command, asks: true })
  // A name on this computer and a web address stay what they are elsewhere, in the same lines.
  for (const command of [
    "ls -a | grep -v .env",
    "grep -rn --exclude=.env x .",
    "find . -name .env",
    "git ls-files .env",
    "git log --grep=.env",
    "git commit -m 'Load .env'",
    "git commit -m 'Load .env, see https://srv/share'",
    "git commit -m 'see https://srv/share/.env'",
    "ls -a | grep -v C:/work/.env",
    "ls -a | grep -v https://srv/share/.env",
  ])
    expect(await asks("bash", command)).toEqual({ kind: "bash", command, asks: false })
  // A search that stays in the folder it names is held to a rule for one below it, where the other computer may have it.
  expect(await read("bash", "find //srv -maxdepth 1", PRIVATE)).toMatchObject({ asked: true })
})
