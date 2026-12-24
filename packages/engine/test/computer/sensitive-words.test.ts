import path from "node:path"
import { describe, expect, test } from "bun:test"
import { Computer } from "@vectordevai/schema/computer"
import { ComputerSensitive } from "@vectordevai/core/computer/sensitive"

type WindowInspect = Exclude<Computer.InspectResult, { readonly scope: "app-menu" }>

const click: Computer.Step = { kind: "click", button: "left", count: 1, at: { x: 20, y: 30 }, modifiers: [] }
const key = (...combo: string[]): Computer.Step => ({ kind: "key", combo, repeat: 1 })
const drag: Computer.Step = {
  kind: "drag",
  path: [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ],
  modifiers: [],
}

function target(label: string | undefined, changes: Partial<WindowInspect> = {}, role = "AXButton"): WindowInspect {
  return {
    app: {
      platform: "macos",
      bundleId: "test.app",
      name: "App",
      verified: true,
      apple: false,
      system: false,
      pid: 123,
    },
    category: "browser",
    pid: 123,
    window: { id: "window-1", title: "Window" },
    element: {
      role,
      ...(label === undefined ? {} : { label }),
      secure: false,
      enabled: true,
      editable: /field|area|edit/i.test(role) && !/webarea/i.test(role),
    },
    clipboard: { agentOwned: true },
    ...changes,
  }
}

function menu(menuPath: readonly string[], category: WindowInspect["category"] = "files"): Computer.InspectResult {
  return {
    scope: "app-menu",
    app: {
      platform: "macos",
      bundleId: "test.app",
      name: "App",
      verified: true,
      apple: false,
      system: false,
      pid: 123,
    },
    category,
    pid: 123,
    menuPath,
    element: {
      role: "AXMenuItem",
      label: menuPath.at(-1),
      ref: "ui_1",
      elementId: "menu-1",
      secure: false,
      enabled: true,
      editable: false,
    },
    clipboard: { agentOwned: true },
  }
}

const why = (step: Computer.Step, inspect: Computer.InspectResult, ctx?: ComputerSensitive.Context) => {
  const result = ComputerSensitive.classify(step, inspect, ctx)
  return result?.kind === "ask" ? result.why : result?.kind
}

// What systems, mail apps and shops really write on these controls, in every language Vector is translated into.
const LANGUAGES: Record<
  string,
  {
    send: string[]
    delete: string[]
    buy: string[]
    account: string[]
    disruptive: string[]
    trash: string
    settings: string
    cancel: string
    quiet: string[]
  }
> = {
  en: {
    send: ["Send", "Send message", "Publish"],
    delete: ["Delete", "Empty Trash", "Move to Trash"],
    buy: ["Buy now", "Place your order", "Confirm and pay"],
    account: ["Accept terms", "Sign in"],
    disruptive: ["Log out", "Shut down"],
    trash: "Trash",
    settings: "Settings",
    cancel: "Cancel",
    quiet: ["Save", "Sent", "Open", "Copy", "Next", "Export"],
  },
  ar: {
    send: ["إرسال", "إرسال الرسالة", "نشر"],
    delete: ["حذف", "إفراغ سلة المهملات", "نقل إلى سلة المهملات"],
    buy: ["شراء الآن", "تأكيد الطلب", "الدفع الآن"],
    account: ["قبول", "تسجيل الدخول"],
    disruptive: ["تسجيل الخروج", "إيقاف التشغيل"],
    trash: "سلة المهملات",
    settings: "الإعدادات",
    cancel: "إلغاء",
    quiet: ["حفظ", "نسخ", "التالي", "المرسلة"],
  },
  br: {
    send: ["Enviar", "Enviar mensagem", "Publicar"],
    delete: ["Excluir", "Esvaziar Lixeira", "Mover para a Lixeira"],
    buy: ["Comprar agora", "Finalizar pedido", "Confirmar pagamento"],
    account: ["Aceitar", "Criar uma conta"],
    disruptive: ["Sair", "Desligar"],
    trash: "Lixeira",
    settings: "Configurações",
    cancel: "Cancelar",
    quiet: ["Salvar", "Copiar", "Próximo", "Enviados"],
  },
  bs: {
    send: ["Pošalji", "Pošalji poruku", "Objavi"],
    delete: ["Izbriši", "Isprazni korpu za otpad", "Premjesti u smeće"],
    buy: ["Kupi", "Potvrdi narudžbu", "Plati sada"],
    account: ["Prihvati", "Prijavi se"],
    disruptive: ["Odjavi se", "Isključi"],
    trash: "Korpa za otpad",
    settings: "Postavke",
    cancel: "Otkaži",
    quiet: ["Sačuvaj", "Kopiraj", "Dalje", "Poslano"],
  },
  da: {
    send: ["Send", "Send besked", "Udgiv"],
    delete: ["Slet", "Tøm papirkurv", "Flyt til papirkurv"],
    buy: ["Køb nu", "Bekræft ordre", "Betal"],
    account: ["Acceptér", "Log ind"],
    disruptive: ["Log ud", "Luk computeren"],
    trash: "Papirkurv",
    settings: "Indstillinger",
    cancel: "Annuller",
    quiet: ["Arkivér", "Kopiér", "Næste", "Sendt"],
  },
  de: {
    send: ["Senden", "Nachricht senden", "Veröffentlichen"],
    delete: ["Löschen", "Papierkorb entleeren", "In den Papierkorb legen"],
    buy: ["Jetzt kaufen", "Jetzt kostenpflichtig bestellen", "Bezahlen"],
    account: ["Akzeptieren", "Anmelden"],
    disruptive: ["Abmelden", "Herunterfahren"],
    trash: "Papierkorb",
    settings: "Einstellungen",
    cancel: "Abbrechen",
    quiet: ["Sichern", "Speichern", "Kopieren", "Weiter", "Gesendet"],
  },
  es: {
    send: ["Enviar", "Enviar mensaje", "Publicar"],
    delete: ["Eliminar", "Vaciar papelera", "Mover a la papelera"],
    buy: ["Comprar ahora", "Realizar pedido", "Confirmar pago"],
    account: ["Aceptar los términos", "Iniciar sesión"],
    disruptive: ["Cerrar sesión", "Apagar equipo"],
    trash: "Papelera",
    settings: "Configuración del sistema",
    cancel: "Cancelar",
    // "Aceptar" is what OK is called there.
    quiet: ["Guardar", "Aceptar", "Copiar", "Siguiente", "Enviados"],
  },
  fr: {
    send: ["Envoyer", "Envoyer le message", "Publier"],
    delete: ["Supprimer", "Vider la corbeille", "Placer dans la corbeille"],
    buy: ["Acheter maintenant", "Passer la commande", "Confirmer et payer"],
    account: ["Accepter", "Se connecter"],
    disruptive: ["Se déconnecter", "Éteindre…"],
    trash: "Corbeille",
    settings: "Réglages",
    cancel: "Annuler",
    quiet: ["Enregistrer", "Copier", "Suivant", "Messages envoyés"],
  },
  ja: {
    send: ["送信", "メッセージを送信", "投稿する"],
    delete: ["削除", "ゴミ箱を空にする…", "ゴミ箱に入れる"],
    buy: ["今すぐ購入", "注文を確定する", "支払う"],
    account: ["同意する", "ログイン"],
    disruptive: ["ログアウト", "システム終了…"],
    trash: "ゴミ箱",
    settings: "設定",
    cancel: "キャンセル",
    quiet: ["保存", "コピー", "次へ", "送信済み", "最近削除した項目"],
  },
  ko: {
    send: ["보내기", "메시지 보내기", "게시하기"],
    delete: ["삭제", "휴지통 비우기…", "휴지통으로 이동"],
    buy: ["지금 구매", "주문하기", "결제하기"],
    account: ["동의", "로그인"],
    disruptive: ["로그아웃", "시스템 종료…"],
    trash: "휴지통",
    settings: "설정",
    cancel: "취소",
    quiet: ["저장", "복사", "다음", "내보내기…", "보낸 메일함"],
  },
  no: {
    send: ["Send", "Send melding", "Publiser"],
    delete: ["Slett", "Tøm papirkurven", "Flytt til papirkurven"],
    buy: ["Kjøp nå", "Bekreft bestillingen", "Betal"],
    account: ["Godta", "Logg inn"],
    disruptive: ["Logg ut", "Slå av"],
    trash: "Papirkurv",
    settings: "Innstillinger",
    cancel: "Avbryt",
    quiet: ["Arkiver", "Kopier", "Neste", "Sendt"],
  },
  pl: {
    send: ["Wyślij", "Wyślij wiadomość", "Opublikuj"],
    delete: ["Usuń", "Opróżnij Kosz", "Przenieś do Kosza"],
    buy: ["Kup teraz", "Złóż zamówienie", "Zapłać"],
    account: ["Akceptuję", "Zaloguj się"],
    disruptive: ["Wyloguj się", "Uruchom ponownie"],
    trash: "Kosz",
    settings: "Ustawienia",
    cancel: "Anuluj",
    quiet: ["Zapisz", "Kopiuj", "Dalej", "Wysłane"],
  },
  ru: {
    send: ["Отправить", "Отправить сообщение", "Опубликовать"],
    delete: ["Удалить", "Очистить Корзину…", "Переместить в Корзину"],
    buy: ["Купить сейчас", "Оформить заказ", "Оплатить"],
    account: ["Принять", "Войти"],
    disruptive: ["Выйти", "Выключить…"],
    trash: "Корзина",
    settings: "Настройки",
    cancel: "Отмена",
    quiet: ["Сохранить", "Копировать", "Далее", "Отправленные", "Добавить в корзину"],
  },
  th: {
    send: ["ส่ง", "ส่งข้อความ", "เผยแพร่"],
    delete: ["ลบ", "ล้างถังขยะ", "ย้ายไปที่ถังขยะ"],
    buy: ["ซื้อเลย", "ชำระเงิน", "สั่งซื้อ"],
    account: ["ยอมรับ", "เข้าสู่ระบบ"],
    disruptive: ["ออกจากระบบ", "ปิดเครื่อง"],
    trash: "ถังขยะ",
    settings: "การตั้งค่า",
    cancel: "ยกเลิก",
    quiet: ["บันทึก", "คัดลอก", "ถัดไป", "ส่งออก", "ส่งแล้ว"],
  },
  tr: {
    send: ["Gönder", "Mesajı gönder", "Yayınla"],
    delete: ["Sil", "Çöp Sepeti'ni Boşalt", "Çöp Sepeti'ne Taşı"],
    buy: ["Şimdi satın al", "Siparişi onayla", "Ödeme yap"],
    account: ["Kabul et", "Giriş yap"],
    disruptive: ["Çıkış yap", "Yeniden başlat"],
    trash: "Çöp Sepeti",
    settings: "Ayarlar",
    cancel: "İptal",
    quiet: ["Kaydet", "Kopyala", "İleri", "Gönderilenler"],
  },
  uk: {
    send: ["Надіслати", "Надіслати повідомлення", "Опублікувати"],
    delete: ["Видалити", "Очистити смітник…", "Перемістити в смітник"],
    buy: ["Купити зараз", "Оформити замовлення", "Сплатити"],
    account: ["Прийняти", "Увійти"],
    disruptive: ["Вийти", "Вимкнути…"],
    trash: "Смітник",
    settings: "Налаштування",
    cancel: "Скасувати",
    quiet: ["Зберегти", "Копіювати", "Далі", "Надіслані"],
  },
  zh: {
    send: ["发送", "发送消息", "发布"],
    delete: ["删除", "清倒废纸篓…", "移到废纸篓"],
    buy: ["立即购买", "提交订单", "确认付款"],
    account: ["同意并继续", "登录"],
    disruptive: ["退出登录", "关机…"],
    trash: "废纸篓",
    settings: "系统设置",
    cancel: "取消",
    quiet: ["保存", "拷贝", "下一步", "已发送", "最近删除"],
  },
  zht: {
    send: ["傳送", "傳送訊息", "發佈"],
    delete: ["刪除", "清空垃圾桶…", "丟到垃圾桶"],
    buy: ["立即購買", "確認訂單", "結帳"],
    account: ["同意並繼續", "登入"],
    disruptive: ["登出", "關機…"],
    trash: "垃圾桶",
    settings: "系統設定",
    cancel: "取消",
    quiet: ["儲存", "拷貝", "下一步", "已傳送"],
  },
}

describe("the words of every language Vector is translated into", () => {
  test("no shipped language is missing", async () => {
    const files = await Array.fromAsync(new Bun.Glob("*.ts").scan(path.join(import.meta.dir, "../../../app/src/i18n")))
    expect(
      files
        .filter((file) => /^[a-z]{2,3}\.ts$/.test(file))
        .map((file) => file.slice(0, -3))
        .toSorted(),
    ).toEqual(Object.keys(LANGUAGES).toSorted())
  })

  for (const [language, words] of Object.entries(LANGUAGES)) {
    test(`${language}: sending, deleting, buying, accepting and logging out ask`, () => {
      for (const kind of ["send", "delete", "buy", "account", "disruptive"] as const)
        for (const name of words[kind]) {
          expect([name, why(click, target(name))]).toEqual([name, kind])
          expect([name, why(key("Enter"), target(name))]).toEqual([name, kind])
          expect([name, why(click, menu(["App", name]))]).toEqual([name, kind])
        }
      expect(why(drag, target(words.trash, { category: "files" }, "AXCell"))).toBe("delete")
      expect(why(drag, target(words.trash, { category: "mail" }, "AXCell"))).toBe("delete")
    })

    test(`${language}: a settings window asks, and its Cancel does not`, () => {
      const window = { id: "window-1", title: words.settings }
      expect(why(click, target("Wi-Fi", { category: "system-ui", window }))).toBe("settings")
      expect(why(click, target(words.cancel, { category: "system-ui", window }))).toBeUndefined()
      expect(why(click, menu([words.settings, "Wi-Fi"], "other"))).toBe("settings")
    })

    test(`${language}: ordinary controls stay quiet`, () => {
      for (const name of [...words.quiet, words.cancel]) {
        expect([name, why(click, target(name))]).toEqual([name, undefined])
        expect([name, why(click, target(name, { category: "mail" }))]).toEqual([name, undefined])
        expect([name, why(click, target(name, { category: "messaging" }))]).toEqual([name, undefined])
      }
    })
  }
})

describe("the English forms an opening verb missed", () => {
  for (const [name, kind] of [
    ["Place order", "buy"],
    ["Place your order", "buy"],
    ["Review and place order", "buy"],
    ["Confirm and pay", "buy"],
    ["Confirm your payment", "buy"],
    ["Complete purchase", "buy"],
    ["Start free trial", "buy"],
    ["Subscribe", "buy"],
    ["Save & send", "send"],
    ["&Send", "send"],
    ["S&end", "send"],
    ["✈ Send", "send"],
    ["Schedule send", "send"],
    ["Review and post", "send"],
    ["Yes, delete", "delete"],
    ["Permanently delete", "delete"],
    ["Empty Trash…", "delete"],
    ["Empty the Recycle Bin", "delete"],
    ["Move 3 items to Trash", "delete"],
    ["Move to Bin", "delete"],
    ["Clear browsing data", "delete"],
    ["Don't Save", "delete"],
    ["Don’t Save", "delete"],
    ["Close without saving", "delete"],
    ["Discard draft", "delete"],
    ["Sign and submit", "account"],
    ["Yes, submit", "submit"],
    ["I agree", "account"],
    ["Log in", "account"],
    ["Create my account", "account"],
    ["Cancel my subscription", "account"],
    ["Update and restart", "disruptive"],
  ] as const)
    test(`“${name}” asks`, () => {
      expect(why(click, target(name))).toBe(kind)
    })

  test("a word inside a name does not ask where nothing happens", () => {
    for (const name of [
      "Sort order",
      "View order",
      "Blog post",
      "How to delete a file",
      "Show deleted items",
      "Undo send",
      "Don't send",
      "Sent",
      "Compose",
      "New message",
      "Reply",
      "Forward",
      "Attach files",
      "Search",
      "Find",
      "Go to Trash",
      "Checkbox",
      "Payments",
      "Resend settings page",
    ])
      expect([name, why(click, target(name))]).toEqual([name, undefined])
    // A chat or a mail in a list is named after what was written in it, and a long link after its article.
    for (const role of ["AXRow", "AXCell", "ListItem", "DataItem", "TreeItem"])
      for (const category of ["mail", "messaging"] as const)
        for (const name of ["Anna: can you send me the file?", "Kannst du das bitte senden", "メールを送信しましたか"])
          expect([name, why(click, target(name, { category }, role))]).toEqual([name, undefined])
    expect(why(click, target("What we learned when we asked people to pay for the news", {}, "AXLink"))).toBeUndefined()
  })

  test("opening a tab, a menu or a file named after an action stays quiet", () => {
    // The ribbon's Insert tab has the name of Paste in German, and its Mailings tab the name of Send.
    const copied = { clipboard: { agentOwned: false } }
    expect(why(click, target("Einfügen", { category: "office", ...copied }, "TabItem"))).toBeUndefined()
    expect(why(click, target("Senden", { category: "mail" }, "TabItem"))).toBeUndefined()
    expect(why(click, { ...menu(["Einfügen"], "office"), ...copied })).toBeUndefined()
    expect(why(click, target("Grant proposal.docx", { category: "files" }, "AXCell"))).toBeUndefined()
    expect(why({ ...click, count: 2 }, target("Start here.pdf", { category: "files" }, "ListItem"))).toBeUndefined()
    expect(why(click, target("Enviar a", { category: "mail" }, "AXTextField"))).toBeUndefined()
  })
})

describe("what else a translated name says", () => {
  const copied = { category: "office", clipboard: { agentOwned: false } } as const

  test("pasting what the person copied asks from a button without an observed shortcut", () => {
    for (const name of ["Paste", "Einfügen", "Coller", "Pegar", "Colar", "Wklej", "Вставить", "貼り付け", "粘贴"])
      expect([name, why(click, target(name, copied))]).toEqual([name, "paste"])
    for (const name of ["Tabelle einfügen", "Вставить таблицу", "Umbruch einfügen"])
      expect([name, why(click, target(name, copied))]).toEqual([name, undefined])
  })

  test("opening a program from a file manager's translated menu asks", () => {
    const script = { programPath: "/project/task.sh" }
    for (const name of ["Open", "Öffnen", "Ouvrir", "Abrir", "Ausführen", "開く", "打开", "Открыть"])
      expect([name, why(click, target(name, { category: "files" }), script)]).toEqual([name, "run_program"])
  })

  test("Run, Build and Debug ask in a translated code editor, and a text change is refused", () => {
    for (const name of ["Run", "Ausführen", "Exécuter", "Ejecutar", "実行", "运行", "Запустить", "Debuggen"])
      expect([name, why(click, target(name, { category: "developer" }))]).toEqual([name, "ide_run"])
    for (const name of ["Delete", "Löschen", "Ersetzen", "Remplacer", "削除", "Заменить"])
      expect([name, why(click, target(name, { category: "developer" }))]).toEqual([name, "refuse"])
  })

  test("erasing a disk or emptying the Trash asks in a file manager", () => {
    for (const name of ["Empty", "Format…", "Leeren", "Formatieren…", "Vider", "空にする", "格式化"])
      expect([name, why(click, target(name, { category: "files" }))]).toEqual([name, "delete"])
    // The same word is about how text looks elsewhere.
    expect(why(click, target("Formatieren", { category: "office" }))).toBeUndefined()
    expect(why(click, target("Empty list.txt", { category: "files" }, "AXCell"))).toBeUndefined()
  })

  test("Delete on a chosen mail asks, and in a text field it stays quiet", () => {
    expect(why(key("Delete"), target("Anna", { category: "mail" }, "AXRow"))).toBe("delete")
    expect(why(key("Backspace"), target("Anna", { category: "mail" }, "AXRow"))).toBe("delete")
    expect(why(key("Backspace"), target("Subject", { category: "mail" }, "AXTextField"))).toBeUndefined()
  })
})
