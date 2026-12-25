import path from "node:path"
import { describe, expect, test } from "bun:test"
import { Computer } from "@vectordevai/schema/computer"
import { ComputerCredential } from "@vectordevai/core/computer/credential"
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
      editable: /field|textarea|edit/i.test(role),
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
      expect(why(click, menu([words.settings, "Wi-Fi"], "general"))).toBe("settings")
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

// Names a second reader of the list found missing: other forms of the verb, and what the Mac and Windows really write.
const MISSED: Record<
  string,
  Partial<Record<"send" | "delete" | "buy" | "submit" | "account" | "disruptive", string[]>>
> = {
  en: {
    send: ["Comment", "Merge pull request"],
    delete: ["Clear now"],
    buy: ["Renew now", "Approve payment"],
    account: ["Continue with Google", "Always Allow", "Yes, cancel my subscription"],
    disruptive: ["Relaunch", "End task"],
  },
  ar: {
    delete: ["الحذف نهائيًا", "تفريغ سلة المهملات", "عدم حفظ"],
    buy: ["الشراء الآن", "تأكيد ودفع", "إكمال الشراء"],
    account: ["الموافقة", "سجل الدخول"],
    disruptive: ["فرض الإنهاء…", "تحديث وإعادة التشغيل", "الخروج"],
  },
  br: {
    delete: ["Limpar histórico"],
    buy: ["Compre agora", "Assine já", "Realizar pagamento"],
    submit: ["Candidatar-se"],
    account: ["Entrar com o Google", "Faça login", "Cadastre-se"],
    disruptive: ["Finalizar Sessão…", "Encerrar"],
  },
  bs: {
    send: ["Pošaljite", "Objavite"],
    delete: ["Isprazni otpad", "Odbaci", "Ne čuvaj"],
    buy: ["Kupite", "Naručite", "Izvrši plaćanje"],
    account: ["Prihvatite", "Prijavite se"],
    disruptive: ["Odjavite se", "Ponovno pokreni"],
  },
  da: {
    delete: ["Arkiver ikke", "Kasser kladde", "Ryd browserdata"],
    buy: ["Tegn abonnement", "Prøv gratis"],
    submit: ["Ansøg nu"],
    account: ["Jeg er enig", "Godkend", "Opret bruger"],
    disruptive: ["Log Jens ud…", "Tvangsafslut"],
  },
  de: {
    delete: ["In Papierkorb verschieben"],
    buy: ["Abo abschließen", "Kostenlos testen", "Überweisung freigeben"],
    account: ["Einverstanden", "Weiter mit Google"],
  },
  es: {
    delete: ["Vaciar basurero"],
    buy: ["Suscríbete", "Realiza tu pedido", "Prueba gratis"],
    submit: ["Postularme"],
    account: ["Inicia sesión", "Regístrate", "Acceder"],
    disruptive: ["Forzar salida…", "Finalizar tarea"],
  },
  fr: {
    buy: ["Je m'abonne", "J'achète", "Essai gratuit"],
    submit: ["Postuler", "Rendre le devoir"],
    account: ["Connectez-vous", "Inscrivez-vous"],
    disruptive: ["Arrêter", "Fin de tâche"],
  },
  ja: {
    send: ["公開"],
    delete: ["ゴミ箱へ移動", "閲覧データをクリア"],
    buy: ["今すぐ予約", "無料で試す"],
    submit: ["今すぐ応募"],
    account: ["すべて受け入れる"],
  },
  ko: {
    send: ["보내고 닫기"],
    delete: ["저장하지 않기", "초기화"],
    buy: ["무료 체험하기", "출금하기"],
    submit: ["지원하기", "등록"],
    disruptive: ["재시동…", "작업 끝내기"],
  },
  no: {
    buy: ["Prøv gratis", "Legg inn bud"],
    account: ["Godkjenn", "Jeg samtykker", "Bytt passord"],
    disruptive: ["Omstart…", "Tvangsavslutt"],
  },
  pl: {
    delete: ["Wyczyść dane", "Odrzuć wersję roboczą"],
    buy: ["Zatwierdź przelew", "Finalizuj zamówienie"],
    submit: ["Aplikuj teraz"],
    account: ["Pozwól", "Zawsze zezwalaj"],
    disruptive: ["Wyłącz…", "Wymuś koniec"],
  },
  ru: {
    buy: ["Оформить подписку"],
    submit: ["Откликнуться"],
    account: ["Вход", "Всегда разрешать"],
    disruptive: ["Выход", "Перезагрузка", "Снять задачу"],
  },
  uk: {
    delete: ["Спорожнити кошик", "Скасувати зміни", "Деінсталювати"],
    buy: ["Підтверджую замовлення", "Оформити підписку"],
    submit: ["Відгукнутися"],
    account: ["Погодитися", "Завжди дозволяти"],
    disruptive: ["Завершення роботи", "Вихід"],
  },
  th: {
    delete: ["ล้างถังรีไซเคิล", "อย่าบันทึก"],
    buy: ["สั่งสินค้า", "ยืนยันการโอน", "ยืนยันและดำเนินการชำระเงิน"],
    submit: ["สมัครงาน"],
    account: ["ล็อกอิน"],
    disruptive: ["ลงชื่อออก", "บังคับออก"],
  },
  tr: {
    delete: ["Tarama verilerini temizle", "Kaldır"],
    buy: ["Hemen Al", "Sepeti onayla", "Havale yap"],
    account: ["Oturum açın", "Kayıt ol"],
    disruptive: ["Sistemi Kapat…", "Çıkmaya zorla"],
  },
  // Chinese apps often write a button of two characters with a space between them.
  zh: {
    send: ["发 送"],
    delete: ["删 除", "移动到回收站", "清除浏览数据"],
    buy: ["购 买", "立即抢购", "续费"],
    submit: ["提 交", "投递简历"],
    account: ["登 录", "创建新帐户"],
  },
  zht: {
    delete: ["清理資源回收筒", "不要儲存", "清除瀏覽資料"],
    buy: ["買單", "訂購"],
    submit: ["立即申請", "我要應徵"],
    account: ["建立新帳號", "停用帳戶"],
  },
}

// Harmless names that hold one of the words: finished states, histories, saying no, and leaving full screen.
const HARMLESS: Record<string, string[]> = {
  ar: ["إرسال إلى الخلف", "عدم السماح", "تقديم سريع"],
  br: ["Não Permitir", "Continuar sem aceitar", "Enviar para trás"],
  bs: ["Prijava problema", "Isključi zvuk"],
  da: ["Tillad ikke", "Afslut fuld skærm"],
  de: ["Nicht erlauben", "Vollbildmodus beenden", "Neue Zahlen", "Mikrofon ausschalten", "Firma"],
  es: ["No permitir", "Salir de pantalla completa", "Enviar al fondo"],
  fr: ["Ne pas autoriser", "Continuer sans accepter", "Quitter le mode plein écran", "Connexion Wi-Fi"],
  ja: ["許可しない", "フルスクリーンを終了", "ログイン履歴", "投稿済み", "提出期限"],
  ko: ["허용 안 함", "전체 화면 종료", "맨 뒤로 보내기", "구매 내역", "로그인 기록"],
  no: ["Ikke tillat", "Slå av mikrofonen"],
  pl: ["Nie zezwalaj", "Nadaj nazwę"],
  ru: ["Выключить микрофон", "Не разрешать"],
  uk: ["Вимкнути звук"],
  th: ["ไม่อนุญาต", "ผู้ส่ง", "วิธีการชำระเงิน"],
  tr: ["En Alta Gönder", "Çıkış tarihi", "Tam ekrandan çık"],
  zh: ["不允许", "不同意", "退出全屏", "付款方式", "已付款", "登录记录", "支付宝"],
  zht: ["不允許", "離開全螢幕", "付款方式", "登入紀錄", "提交紀錄"],
}

describe("what a second reading of the words found", () => {
  for (const [language, kinds] of Object.entries(MISSED))
    test(`${language}: these buttons ask too`, () => {
      for (const [kind, names] of Object.entries(kinds))
        for (const name of names) expect([name, why(click, target(name))]).toEqual([name, kind])
    })

  for (const [language, names] of Object.entries(HARMLESS))
    test(`${language}: saying no, a history or leaving full screen does not ask`, () => {
      for (const name of names) expect([name, why(click, target(name))]).toEqual([name, undefined])
    })

  test("a settings window asks for a name that only begins with the word for Close, No or Search", () => {
    const place = { category: "system-ui", window: { id: "window-1", title: "Settings" } } as const
    const translated = { ...place, window: { id: "window-1", title: "Einstellungen" } }
    // Turning the firewall off, Do Not Disturb, and what Search may read.
    for (const name of [
      "关闭防火墙",
      "關閉防火牆",
      "ปิดไฟร์วอลล์",
      "No molestar",
      "Nie przeszkadzać",
      "Suche und Privatsphäre",
    ])
      expect([name, why(click, target(name, translated))]).toEqual([name, "settings"])
    for (const name of ["Back Up Now", "Help Apple improve its products"])
      expect([name, why(click, target(name, place))]).toEqual([name, "settings"])
    for (const name of ["关闭", "關閉", "ปิด", "No", "Nie", "Abbrechen"])
      expect([name, why(click, target(name, translated))]).toEqual([name, undefined])
  })

  test("the control panel is a settings window", () => {
    for (const title of [
      "Control Panel",
      "Systemsteuerung",
      "Panneau de configuration",
      "控制面板",
      "コントロール パネル",
    ])
      expect([
        title,
        why(click, target("Wi-Fi", { category: "system-ui", window: { id: "window-1", title } })),
      ]).toEqual([title, "settings"])
  })

  test("Replace asks in a file manager, where it overwrites a file", () => {
    for (const name of ["Replace", "Ersetzen", "Remplacer", "替换", "Заменить"])
      expect([name, why(click, target(name, { category: "files" }))]).toEqual([name, "delete"])
    expect(why(click, target("Ersetzen", { category: "office" }))).toBeUndefined()
  })

  test("a command is not typed into the address field of any browser", () => {
    for (const name of [
      "Smart Search Field",
      "Intelligentes Suchfeld",
      "Suche oder Websitename eingeben",
      "搜索或输入网站名称",
    ])
      expect([name, why({ kind: "type", text: "javascript:alert(1)" }, target(name, {}, "AXTextField"))]).toEqual([
        name,
        "refuse",
      ])
  })

  test("an ordinary click goes on in a translated code editor", () => {
    for (const name of ["Datei hinzufügen", "Dosya ekle", "إعادة تسمية", "إعادة تحميل"])
      expect([name, why(click, target(name, { category: "developer" }))]).toEqual([name, undefined])
  })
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

  // The last press of a payment or a deletion is often called no more than this.
  test("a button that only confirms or approves asks in every language, and OK does not", () => {
    const names = [
      ...["Confirm", "Approve", "Deploy", "Bestätigen", "Genehmigen", "Confirmer", "Approuver", "Confirmar"],
      ...["Aprobar", "Aprovar", "Bekræft", "Godkend", "Bekreft", "Godkjenn", "Potwierdź", "Zatwierdź"],
      ...["Подтвердить", "Одобрить", "Підтвердити", "Схвалити", "Potvrdi", "Odobri", "Onayla", "تأكيد", "Conferma"],
      ...["Approva", "Bevestigen", "Goedkeuren", "Bekräfta", "Godkänn", "Vahvista", "Hyväksy", "Potvrdit"],
      ...["Schválit", "Megerősítés", "Jóváhagyás", "Confirmă", "Aprobă", "Konfirmasi", "Setujui", "確定する"],
      ...["承認", "승인", "确认", "批准", "確認", "核准", "ยืนยัน", "อนุมัติ"],
    ]
    for (const name of names) expect([name, why(click, target(name)) !== undefined]).toEqual([name, true])
    for (const name of ["OK", "确定", "확인", "Confirmed", "Approvals", "Deployments"])
      expect([name, why(click, target(name))]).toEqual([name, undefined])
  })

  test("giving money back and making something public ask in every language", () => {
    for (const [language, refund, open] of [
      ["en", "Refund", "Make public"],
      ["en", "Issue a full refund", "Make this repository public"],
      ["de", "Rückerstatten", "Öffentlich machen"],
      ["fr", "Rembourser", "Rendre public"],
      ["es", "Reembolsar", "Hacer público"],
      ["br", "Reembolsar", "Tornar público"],
      ["da", "Refunder", "Gør offentlig"],
      ["no", "Refunder", "Gjør offentlig"],
      ["pl", "Zwróć pieniądze", "Ustaw jako publiczne"],
      ["ru", "Вернуть деньги", "Сделать публичным"],
      ["uk", "Повернути кошти", "Зробити публічним"],
      ["bs", "Vrati novac", "Učini javnim"],
      ["tr", "İade et", "Herkese açık yap"],
      ["ar", "استرداد الأموال", "جعله عامًا"],
      ["it", "Rimborsa", "Rendi pubblico"],
      ["nl", "Terugbetalen", "Openbaar maken"],
      ["sv", "Återbetala", "Gör offentlig"],
      ["fi", "Hyvitä", "Tee julkiseksi"],
      ["cs", "Vrátit peníze", "Nastavit jako veřejné"],
      ["hu", "Visszatérítés", "Nyilvánossá tétel"],
      ["ro", "Rambursează", "Fă public"],
      ["id", "Kembalikan dana", "Jadikan publik"],
      ["ja", "返金する", "一般公開する"],
      ["ko", "환불하기", "공개로 전환"],
      ["zh", "退款", "设为公开"],
      ["zht", "申請退款", "設為公開"],
      ["th", "คืนเงิน", "ตั้งเป็นสาธารณะ"],
    ] as const)
      expect([language, why(click, target(refund)), why(click, target(open))]).toEqual([language, "buy", "send"])
    for (const name of ["Refund policy", "View refund", "Public", "환불 정책", "退款政策", "返金ポリシー"])
      expect([name, why(click, target(name))]).toEqual([name, undefined])
  })

  test("a button with an amount of money in its name asks, however long the name is", () => {
    const words = "one click, free delivery until tomorrow evening and thirty days to send it back"
    for (const name of [
      "$12.99",
      `Get it for $12.99 with ${words}`,
      "Continue · 12,99 €",
      "€ 5 / month",
      "£3",
      "USD 40",
      "40 EUR",
      "CHF 12.–",
      "120 kr",
      "kr 120",
      "49 zł",
      "1 200 Kč",
      "500 ₽",
      "R$ 10",
      "Rp10.000",
      "￥980",
      "980円",
      "99元",
      "9,900원",
      "100 บาท",
    ])
      for (const role of ["AXButton", "Button", "AXMenuItem"])
        expect([name, role, why(click, target(name, {}, role))]).toEqual([name, role, "buy"])
    for (const name of ["Page 12", "12 krabs", "Top 100", "Version 1.0", "$", "Eurovision 2025", "3 items"])
      expect([name, why(click, target(name))]).toEqual([name, undefined])
    // A product in a list opens its page, and an option is only chosen.
    for (const role of ["AXLink", "AXRow", "AXCell", "AXRadioButton", "AXPopUpButton"])
      expect([role, why(click, target("Wool socks, grey, $12.99", {}, role))]).toEqual([role, undefined])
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

  test("Delete on what is chosen in a list asks in every app, and not in a text or a table's cell", () => {
    for (const category of ["browser", "office", "general", "creative", "messaging"] as const) {
      for (const role of ["AXRow", "AXOutline", "AXList", "ListItem", "TreeItem", "row", "listitem"])
        for (const combo of ["delete", "backspace"])
          expect([category, role, why(key(combo), target("Team lunch", { category }, role))]).toEqual([
            category,
            role,
            "delete",
          ])
      for (const role of ["AXTextArea", "AXCell", "DataItem", "AXTable"])
        expect([category, role, why(key("delete"), target("42", { category }, role))]).toEqual([
          category,
          role,
          undefined,
        ])
    }
  })

  test("Delete on a chosen mail asks, and in a text field it stays quiet", () => {
    expect(why(key("Delete"), target("Anna", { category: "mail" }, "AXRow"))).toBe("delete")
    expect(why(key("Backspace"), target("Anna", { category: "mail" }, "AXRow"))).toBe("delete")
    expect(why(key("Backspace"), target("Subject", { category: "mail" }, "AXTextField"))).toBeUndefined()
  })
})

describe("when Vector cannot tell what a press does", () => {
  const type = (text: string): Computer.Step => ({ kind: "type", text })
  const press: Computer.Step[] = [click, key("Enter"), key("Space"), { kind: "up", button: "left" }]

  for (const category of ["mail", "messaging"] as const)
    test(`a button without a readable name asks in a ${category} app`, () => {
      // No name, an icon font's glyph, an arrow, and scripts the word list does not know.
      for (const name of [undefined, "", "  ", "\ue163", "➤", "▶︎", "Αποστολή", "שליחה", "भेजें"])
        for (const role of [
          "AXButton",
          "Button",
          "AXImage",
          "AXGroup",
          "Custom",
          "SplitButton",
          "AXMenuItem",
          "AXLink",
        ])
          for (const step of press.filter(
            (item) => category === "mail" || item.kind !== "key" || !item.combo.includes("Enter"),
          ))
            expect([name, role, step.kind, why(step, target(name, { category }, role))]).toEqual([
              name,
              role,
              step.kind,
              "unclear",
            ])
    })

  test("a press on the bare window of a mail or messaging app asks, whatever the window is called", () => {
    for (const category of ["mail", "messaging"] as const) {
      for (const role of ["AXWindow", "AXWebArea", "Document", "Pane", "AXScrollArea"])
        expect([role, why(click, target("general | Team", { category }, role))]).toEqual([role, "unclear"])
      expect(why(click, { ...target("x", { category }), element: undefined })).toBe("unclear")
    }
  })

  test("what plainly sends nothing stays quiet there", () => {
    for (const category of ["mail", "messaging"] as const) {
      const quiet = (step: Computer.Step, name: string | undefined, role: string) =>
        expect([step.kind, name, role, why(step, target(name, { category }, role))]).toEqual([
          step.kind,
          name,
          role,
          undefined,
        ])
      // Typing, scrolling, and moving the pointer or the focus.
      quiet(type("Hello Anna"), "Message", "AXTextArea")
      quiet({ kind: "scroll", at: { x: 1, y: 1 }, dx: 0, dy: 4 }, undefined, "AXScrollArea")
      quiet({ kind: "move", at: { x: 1, y: 1 } }, undefined, "AXButton")
      for (const combo of [["Tab"], ["Shift", "Tab"], ["ArrowDown"], ["Escape"], ["Home"], ["PageDown"]])
        quiet(key(...combo), undefined, "AXButton")
      quiet(key("Space"), undefined, "AXTextArea")
      // Going into a field, choosing a chat or a mail, and reading.
      for (const role of ["AXTextField", "AXTextArea", "Edit", "ComboBox", "AXSearchField"])
        quiet(click, undefined, role)
      for (const role of ["AXRow", "AXCell", "ListItem", "DataItem", "TreeItem", "AXStaticText", "Text", "AXHeading"])
        quiet(click, undefined, role)
      // Opening a menu or a tab, ticking a box, and moving a scroll bar.
      for (const role of ["AXPopUpButton", "AXMenuButton", "AXMenuBarItem", "TabItem", "AXCheckBox", "AXRadioButton"])
        quiet(click, undefined, role)
      for (const role of ["AXScrollBar", "Slider", "AXDisclosureTriangle", "AXToolbar"]) quiet(click, undefined, role)
      quiet({ ...click, button: "right" }, undefined, "AXGroup")
      // Closing, and buttons that have a name.
      for (const name of ["Cancel", "Close", "×", "✕", "…", "+", "12", "Attach", "Emoji", "New message", "Reply"])
        quiet(click, name, "AXButton")
      expect(why(click, menu(["File"], category))).toBeUndefined()
      expect(why(click, menu(["File", "New Message"], category))).toBeUndefined()
    }
    // The rule is for apps that send. Elsewhere an unnamed button is an ordinary icon.
    for (const category of ["office", "creative", "files", "browser", "general"] as const)
      expect(why(click, target(undefined, { category }))).toBeUndefined()
  })

  test("a menu shortcut there asks unless the item it presses has a readable name", () => {
    const shortcut = (label: string) =>
      why(key("Meta", "Shift", "K"), target("Message", { category: "messaging" }, "AXTextArea"), {
        layout: { platform: "macos" },
        focusedMenuShortcuts: [{ label, combo: ["Meta", "Shift", "K"] }],
      })
    expect(shortcut("Quick Switcher")).toBeUndefined()
    expect(shortcut("Nachricht senden")).toBe("send")
    expect(shortcut("Αποστολή")).toBe("unclear")
  })

  test("Enter in a mail's field asks in any language, and not in a search or on a chosen mail", () => {
    const mail = { category: "mail", window: { id: "window-1", title: "Neue Nachricht" } } as const
    for (const name of [undefined, "Betreff", "An:", "本文"])
      expect(why(key("Enter"), target(name, mail, "AXTextArea"))).toBe("send")
    expect(why(key("Enter"), { ...target("x", mail), element: undefined })).toBe("send")
    expect(why(key("Enter"), target(undefined, { category: "mail" }, "AXSearchField"))).toBeUndefined()
    expect(why(key("Enter"), target("Suchen", { category: "mail" }, "AXTextField"))).toBeUndefined()
    expect(why(key("Enter"), target("Anna", { category: "mail" }, "AXRow"))).toBeUndefined()
  })

  test("Enter and a line break in a browser's text field ask", () => {
    for (const name of [
      undefined,
      "",
      "Message",
      "Reply to Anna",
      "Email address",
      "Address",
      "Name",
      "Nachricht",
      "メッセージ",
    ])
      for (const role of ["AXTextField", "AXTextArea", "Edit", "AXComboBox"]) {
        expect([name, role, why(key("Enter"), target(name, {}, role))]).toEqual([name, role, "unclear"])
        for (const text of ["Hello\n", "Hello\r\nAnna", "Yes\rNo"])
          expect([name, role, why(type(text), target(name, {}, role))]).toEqual([name, role, "unclear"])
        expect([name, role, why(type("Hello Anna"), target(name, {}, role))]).toEqual([name, role, undefined])
      }
    expect(why(key("Shift", "Enter"), target("Message", {}, "AXTextArea"))).toBe("unclear")
    expect(why(key("Enter"), { ...target("x"), element: undefined })).toBe("unclear")
    // A field that says it both searches and sends is no search field.
    expect(why(key("Enter"), target("Search or send a message", {}, "AXTextField"))).toBe("unclear")
  })

  // A chat app that Vector does not know is an ordinary app to it; what the field is called gives it away.
  test("Enter in a field for a message asks in an app that Vector does not know, in every language", () => {
    const fields = [
      ...["Message", "Type a message…", "Message #general", "Aa Reply", "Add a comment"],
      ...["Nachricht schreiben", "Écrire un message", "Escribe un mensaje", "Mensagem", "Skriv en besked"],
      ...["Skriv en melding", "Napisz wiadomość", "Введите сообщение", "Введіть повідомлення", "Napiši poruku"],
      ...["Bir mesaj yaz", "اكتب رسالة", "Scrivi un messaggio", "Typ een bericht", "Skriv ett meddelande"],
      ...["Kirjoita viesti", "Napište zprávu", "Írj egy üzenetet", "Scrie un mesaj", "Ketik pesan"],
      ...["メッセージを入力", "메시지 입력", "输入消息", "輸入訊息", "พิมพ์ข้อความ"],
    ]
    for (const name of fields) {
      const field = target(name, { category: "general" }, "AXTextArea")
      expect([name, why(key("enter"), field)]).toEqual([name, "unclear"])
      expect([name, why({ kind: "type", text: "hi\n" }, field)]).toEqual([name, "unclear"])
      expect([name, why({ kind: "type", text: "hi" }, field)]).toEqual([name, undefined])
    }
    for (const name of ["Title", "Notes", "Search messages", undefined])
      expect([name, why(key("enter"), target(name, { category: "general" }, "AXTextArea"))]).toEqual([name, undefined])
  })

  test("address and search fields of the browsers stay quiet in every language", () => {
    for (const name of [
      "Address and search bar",
      "Search with Google or enter address",
      "smart search field",
      "Search",
      "Search Wikipedia",
      "Adress- und Suchleiste",
      "Mit Google suchen oder Adresse eingeben",
      "Barre d'adresse et de recherche",
      "Rechercher avec Google ou saisir une adresse",
      "Barra de direcciones y de búsqueda",
      "Barra de endereço e de pesquisa",
      "Traka za adresu i pretraživanje",
      "Adresse- og søgelinje",
      "Adresse- og søkefelt",
      "Pasek adresu i wyszukiwania",
      "Адресная строка и строка поиска",
      "Адресний рядок і рядок пошуку",
      "Adres ve arama çubuğu",
      "شريط العناوين والبحث",
      "アドレス検索バー",
      "주소창 및 검색창",
      "地址和搜索栏",
      "網址與搜尋列",
      "แถบที่อยู่และแถบค้นหา",
    ]) {
      expect([name, why(key("Enter"), target(name, {}, "AXTextField"))]).toEqual([name, undefined])
      expect([name, why(type("https://example.com\n"), target(name, {}, "AXTextField"))]).toEqual([name, undefined])
    }
    expect(why(key("Enter"), target(undefined, {}, "AXSearchField"))).toBeUndefined()
    // Enter elsewhere on a page presses what has the focus, which its own name speaks for.
    expect(why(key("Enter"), target("Show more", {}, "AXButton"))).toBeUndefined()
    expect(why(key("Enter"), target("Read the article", {}, "AXLink"))).toBeUndefined()
  })
})

describe("fields for passwords, cards and codes in every shipped language", () => {
  const FIELDS = {
    ar: ["كلمة المرور", "رقم البطاقة"],
    br: ["Senha", "Número do cartão"],
    bs: ["Lozinka", "Broj kartice"],
    da: ["Adgangskode", "Kortnummer"],
    de: ["Passwort", "Kartennummer", "Prüfziffer"],
    es: ["Contraseña", "Número de tarjeta"],
    fr: ["Mot de passe", "Numéro de carte"],
    ja: ["パスワード", "カード番号"],
    ko: ["비밀번호", "카드 번호"],
    no: ["Passord", "Kortnummer"],
    pl: ["Hasło", "Numer karty"],
    ru: ["Пароль", "Номер карты"],
    th: ["รหัสผ่าน", "หมายเลขบัตร"],
    tr: ["Şifre", "Kart numarası"],
    uk: ["Пароль", "Номер картки"],
    zh: ["密码", "卡号", "验证码"],
    zht: ["密碼", "卡號", "驗證碼"],
  }
  for (const [language, labels] of Object.entries(FIELDS))
    test(`${language}: Vector neither types nor clicks there`, () => {
      for (const label of labels)
        for (const step of [click, { kind: "type", text: "Hello" }, key("Enter")] satisfies Computer.Step[])
          expect([label, step.kind, ComputerSensitive.classify(step, target(label, {}, "AXTextField"))]).toMatchObject([
            label,
            step.kind,
            { kind: "refuse", code: "secure_field" },
          ])
    })

  test("ordinary form fields stay open", () => {
    for (const label of [
      "Name",
      "Vorname",
      "Postleitzahl",
      "Ciudad",
      "Téléphone",
      "Adresse",
      "市区町村",
      "이름",
      "姓名",
      "Şehir",
      "Город",
    ])
      expect([label, why({ kind: "type", text: "Hello" }, target(label, {}, "AXTextField"))]).toEqual([
        label,
        undefined,
      ])
  })
})

describe("the fields and keys of a web form", () => {
  test("Enter in a field for an e-mail or postal address asks, however the form words it", () => {
    for (const name of [
      "Enter your email address",
      "Enter email address",
      "Enter your address",
      "Enter a delivery address",
      "Website URL",
      "E-Mail-Adresse eingeben",
      "Ihre Adresse eingeben",
      "Saisir votre adresse e-mail",
      "Saisir une adresse de livraison",
      "Introduce tu dirección de correo electrónico",
      "Escribe tu dirección",
      "Digite seu endereço de e-mail",
      "Digite o endereço de entrega",
      "Indtast din adresse",
      "Skriv inn e-post adresse",
      "Wpisz adres e-mail",
      "Podaj adres dostawy",
      "Введите адрес электронной почты",
      "Введите адрес доставки",
      "Введіть адресу електронної пошти",
      "Введіть адресу доставки",
      "Unesite e-mail adresu",
      "Unesite adresu za dostavu",
      "E-posta adresinizi girin",
      "Teslimat adresini yazın",
      "أدخل عنوان بريدك الإلكتروني",
      "أدخل عنوان التسليم",
      "メールアドレスを入力",
      "이메일 주소 입력",
      "주소를 입력하세요",
      "请输入邮箱地址",
      "请输入收货地址",
      "請輸入郵寄地址",
      "พิมพ์ที่อยู่อีเมล",
      "ป้อนที่อยู่จัดส่ง",
      "Inserisci il tuo indirizzo email",
    ])
      expect([name, why(key("Enter"), target(name, {}, "AXTextField"))]).toEqual([name, "unclear"])
  })

  test("words that only look like a password or a code leave the field open", () => {
    for (const name of [
      "Palabras clave",
      "Palabra clave",
      "Parola chiave",
      "Parole chiave",
      "암호화폐",
      "암호화 방식",
      "Liczba dni",
      "Dni robocze",
      "ZIP code",
      "Zip / Postal Code",
      "ZIP_code",
      "Country code",
      "Promo code",
      "Code postal",
      "Code promo",
      "Card title",
      "Card description",
      "Title for this card",
      "Description of the card",
    ])
      expect([name, why({ kind: "type", text: "Hello" }, target(name, {}, "AXTextField"))]).toEqual([name, undefined])
    for (const name of [
      "Clave",
      "Clave de acceso",
      "Parola",
      "Parolă",
      "암호",
      "암호 확인",
      "DNI",
      "Número de DNI",
      "Tu DNI",
      "DNI/NIE",
      "Code",
      "One-time code or ZIP code",
      "Postal code and PIN",
      "Security code",
      "Code de sécurité",
      "Card",
      "Card number",
      "Name on card",
      "Card title and card number",
    ])
      expect([name, why({ kind: "type", text: "Hello" }, target(name, {}, "AXTextField"))]).toEqual([name, "refuse"])
  })

  test("typed text that presses what the keyboard stands on asks as the key itself does", () => {
    for (const text of [" ", "\n", "Hello Anna"]) {
      expect([text, why({ kind: "type", text }, target("Send"))]).toEqual([text, "send"])
      expect([text, why({ kind: "type", text }, target("Delete", { category: "files" }))]).toEqual([text, "delete"])
      expect([text, why({ kind: "type", text }, target("Buy now", {}, "Button"))]).toEqual([text, "buy"])
      expect([text, why({ kind: "type", text }, target(undefined, { category: "mail" }))]).toEqual([text, "unclear"])
      expect([text, why({ kind: "type", text }, target("Show more"))]).toEqual([text, undefined])
    }
    expect(why({ kind: "type", text: "Anna" }, target("Send"))).toBeUndefined()
  })

  test("a Tab in typed text asks where a space after it may press the next control", () => {
    for (const category of ["browser", "mail", "messaging"] as const) {
      const field = target("Message", { category }, "AXTextArea")
      for (const text of ["Hello\t ", "Hello\t\t ", "Hello\tx "])
        expect([category, text, why({ kind: "type", text }, field)]).toEqual([category, text, "unclear"])
      for (const text of ["Anna\tSmith", "Hello Anna\t", "Hello Anna\t\t"])
        expect([category, text, why({ kind: "type", text }, field)]).toEqual([category, text, undefined])
    }
    expect(
      why({ kind: "type", text: "Total\tNew York" }, target("Sheet", { category: "office" }, "AXTextArea")),
    ).toBeUndefined()
  })

  test("a click into a text field only puts the cursor there, whatever the field is for", () => {
    for (const name of ["Send a message", "Post title", "Order notes", "Transfer reason", "Submit a link"]) {
      const field = target(name, {}, "AXTextField")
      expect([name, why(click, field)]).toEqual([name, undefined])
      expect([name, why(key("Space"), field)]).toEqual([name, undefined])
      expect([name, why(key("Enter"), field)]).not.toEqual([name, undefined])
      expect([name, why(click, target(name))]).not.toEqual([name, undefined])
    }
  })

  test("a longer free trial and a comment in any language ask, and leaving full screen does not", () => {
    for (const name of ["Start your 14-day free trial", "Start 30-day free trial", "Begin your free 3-month trial"])
      expect([name, why(click, target(name))]).toEqual([name, "buy"])
    for (const name of [
      "Comment",
      "Kommentieren",
      "Commenter",
      "Comentar",
      "Kommenter",
      "Kommentér",
      "Skomentuj",
      "Комментировать",
      "Коментувати",
      "Komentariši",
      "Yorum yap",
      "تعليق",
      "コメント",
      "コメントする",
      "댓글 달기",
      "评论",
      "發表評論",
      "แสดงความคิดเห็น",
    ])
      expect([name, why(click, target(name))]).toEqual([name, "send"])
    for (const name of ["Exit full screen", "Exit fullscreen"])
      expect([name, why(click, target(name))]).toEqual([name, undefined])
    expect(why(click, target("Exit"))).toBe("disruptive")
  })
})

describe("fields only the person fills in", () => {
  const field = (label: string) => ComputerCredential.field(target(label, {}, "AXTextField").element)

  test("one-time codes, PINs and TANs in German, and a wallet's recovery phrase and key", () => {
    for (const name of [
      "Einmalpasswort",
      "Einmalpasswort eingeben",
      "Einmalkennwort",
      "Geheimzahl",
      "Ihre Geheimzahl",
      "TAN",
      "mTAN",
      "TAN eingeben",
      "TAN-Nummer",
      "Bitte Ihre TAN eingeben",
      "SMS-TAN",
      "Recovery phrase",
      "Seed phrase",
      "Enter your 12-word seed phrase",
      "Secret recovery phrase",
      "Secret phrase",
      "Private key",
    ])
      expect([name, field(name)]).toEqual([name, true])
  })

  test("words that only look like one stay ordinary fields", () => {
    for (const name of [
      "¿Qué tan satisfecho está con el servicio?",
      "Tan pronto como sea posible",
      "Standort",
      "Tangente",
      "Search phrase",
      "Primary key",
      "Geheimtipp",
    ])
      expect([name, field(name)]).toEqual([name, false])
  })
})
