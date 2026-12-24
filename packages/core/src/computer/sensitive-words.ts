export * as ComputerWords from "./sensitive-words"

/**
 * The one list of words that say what a control does, in the languages Vector is translated into and a few common
 * ones beside them. The classifier, the desktop's gate and the credential check all read it, so no second list may
 * exist anywhere. A missing word means a missing question: add words freely, and take one out only when it names
 * something harmless.
 *
 * Each entry is a list of alternatives in regular-expression syntax, in lower case, matched as whole words:
 *   …  stands for up to three words in between ("place…order" is also "Place your order")
 *   *  stands for the rest of a word
 *   $  ends the name, for a word that says something else when more follows
 * "launch" leaves out the word for starting, which is the name of the Windows Start button in several languages.
 * Japanese, Chinese and Thai write no spaces and Korean joins its endings, so theirs are found anywhere in a name.
 */
export type Kind =
  | "send"
  | "delete"
  | "wipe"
  | "trash"
  | "buy"
  | "submit"
  | "account"
  | "disruptive"
  | "settings"
  | "paste"
  | "open"
  | "launch"
  | "run"
  | "edit"
  | "search"
  | "address"
  | "cancel"
  | "secret"

type Words = Partial<Record<Kind, string>>

/**
 * English verbs that are often nouns too ("Sort order", "Blog post"), so they count only where a name opens with them.
 * There they count whatever the control is, a chat or a file named "Order 12" included.
 */
const OPENING: Words = {
  send: "send|post|publish",
  delete: "delete|erase|uninstall|remove permanently|move to (?:trash|recycle bin)",
  buy: "pay|buy|purchase|order|transfer|donate|withdraw",
  submit: "submit",
  account: "sign|accept|agree|create account*|close account*|change (?:password|email|account)*|revoke consent*",
  disruptive: "quit|exit|log out|log off|sign out|shut down|restart",
  paste: "paste",
  open: "open",
  launch: "run|launch|install",
  run: "run|build|debug|start debugging",
  edit: "cut|delete|undo|redo|replace|insert|format|refactor",
  cancel: "cancel|close|back|help|search",
}

/** These also say it further in, in the short name of a button or a menu item. ^ holds a word to the start. */
const ANYWHERE: Record<string, Words> = {
  en: {
    send: "send|publish|post now|share now|and post|^tweet|^repost",
    delete:
      "delete|erase|uninstall|wipe|^discard|don't save|do not save|(?:remove|delete)…(?:permanently|forever)|permanently remove|to…(?:trash|bin)|empty…(?:trash|bin|junk|spam)|clear…(?:history|data|chat|conversation|everything)|clear all|and discard|without saving|factory reset",
    wipe: "^empty|^format",
    trash: "trash|recycle bin|wastebasket|^bin$",
    buy: "buy|pay|purchase|donate|^subscribe|^book now|^reserve now|^upgrade now|(?:place|confirm|complete|finish|finalize|and)…order|(?:confirm|make|complete|authorize|schedule)…(?:payment|booking|reservation|subscription|transfer|purchase|donation)|place…(?:bid|bet|trade)|(?:start|begin)…(?:trial|subscription)|and (?:subscribe|transfer|withdraw|book)|add…funds",
    submit: "submit|^turn in|^apply now",
    account:
      "i (?:agree|accept|consent)|and (?:accept|agree|sign|allow)|accept…terms|sign in|sign up|log in|^login|^log on|^allow|^grant|^authorize|^authorise|^deactivate|(?:create|open|close|deactivate)…account|change…(?:password|email)|(?:give|grant|allow)…access|^cancel…(?:subscription|membership|plan|account)",
    disruptive: "log out|^logout|sign out|and (?:quit|exit|restart|shut down|reboot)|^reboot|^force quit",
    search: "search*|find",
    address: "address bar|address field|address and search bar|enter…address|location bar|url",
    cancel: "^not now|^later|^no",
    secret:
      "password|passphrase|passcode|otp|pin|cvv|cvc|card|code|social security|ssn|national id|id number|identification number|passport|api key|access token|secret key",
  },
  de: {
    send: "senden|sende|abschicken|absenden|versenden|verschicken|schicken|veröffentlichen|posten|jetzt teilen",
    delete:
      "löschen|(?:endgültig|dauerhaft) entfernen|deinstallieren|verwerfen|nicht (?:speichern|sichern)|in den papierkorb|papierkorb…(?:leeren|entleeren)",
    wipe: "leeren|entleeren|formatieren",
    trash: "papierkorb",
    buy: "kaufen|bezahlen|zahlen$|bestellen|überweisen|spenden|buchen|reservieren|abonnieren|zahlungspflichtig*|kostenpflichtig*|(?:kauf|zahlung|bestellung|buchung|überweisung)…(?:abschließen|bestätigen|aufgeben)|geld abheben|auszahlen|einzahlen",
    submit: "einreichen|abgeben|übermitteln",
    account:
      "anmelden|einloggen|registrieren|akzeptieren|zustimmen|stimme…zu|annehmen|einwilligen|unterschreiben|unterzeichnen|konto…(?:erstellen|anlegen|eröffnen|schließen)|(?:passwort|kennwort|e-mail-adresse)…ändern|widerrufen|zulassen|erlauben|autorisieren|kündigen",
    disruptive: "beenden|abmelden|ausloggen|herunterfahren|neu starten|neustart*|ausschalten",
    settings: "*einstellungen|optionen|konfiguration",
    paste: "einfügen|inhalte einfügen|(?:als|ohne)…einfügen",
    open: "öffnen",
    launch: "ausführen|starten|installieren",
    run: "ausführen|starten|debuggen|erstellen|kompilieren",
    edit: "ausschneiden|löschen|rückgängig|wiederholen|wiederherstellen|ersetzen|einfügen|formatieren|umgestalten",
    search: "suche|suchen|durchsuchen|suchbegriff*|suchleiste|suchfeld|websuche",
    address: "adressleiste|adress- und suchleiste|adresse eingeben",
    cancel: "abbrechen|schließen|zurück|hilfe|später|nein|suche|suchen",
    secret:
      "passwort*|kennwort*|kartennummer|kreditkart*|prüfziffer|sicherheitscode|bestätigungscode|verifizierungscode|einmalcode|ausweisnummer|reisepass*|personalausweis*|sozialversicherungsnummer|zugriffstoken",
  },
  fr: {
    send: "envoyer|publier|poster un*|partager maintenant|diffuser",
    delete:
      "supprimer|effacer|d[ée]sinstaller|vider…corbeille|(?:placer|d[ée]placer|mettre|jeter)…corbeille|abandonner|(?:ignorer|annuler) les modifications|ne pas enregistrer",
    wipe: "vider|formater",
    trash: "corbeille",
    buy: "acheter|payer|commander|r[ée]server|s'abonner|faire un don|(?:passer|valider|confirmer|finaliser|r[ée]gler)…(?:commande|achat|paiement|r[ée]servation|virement)|(?:effectuer|faire)…(?:virement|paiement)|virer…argent",
    submit: "soumettre",
    account:
      "se connecter|connexion|s'identifier|s'inscrire|accepter|accepte|j'accepte|signer|consentir|(?:cr[ée]er|fermer|cl[ôo]turer)…compte|(?:changer|modifier)…(?:mot de passe|e-mail|compte)|autoriser|r[ée]voquer|r[ée]silier",
    disruptive: "quitter|(?:se )?d[ée]connecter|d[ée]connexion|fermer la session|[ée]teindre|red[ée]marrer",
    settings: "param[èe]tres|pr[ée]f[ée]rences|r[ée]glages|options",
    paste: "coller",
    open: "ouvrir",
    launch: "ex[ée]cuter|lancer|installer",
    run: "ex[ée]cuter|lancer|d[ée]boguer|d[ée]marrer le d[ée]bogage|g[ée]n[ée]rer|compiler|construire",
    edit: "couper|supprimer|r[ée]tablir|remplacer|ins[ée]rer|mettre en forme|formater|refactoriser",
    search: "rechercher|recherche|chercher",
    address: "barre d'adresse|saisir…adresse",
    cancel: "annuler|fermer|retour|aide|plus tard|non|rechercher",
    secret:
      "mot de passe|phrase secr[èe]te|code…(?:s[ée]curit[ée]|v[ée]rification|confirmation|pin)|num[ée]ro de carte|carte bancaire|carte de cr[ée]dit|cryptogramme*|num[ée]ro de s[ée]curit[ée] sociale|passeport|pi[èe]ce d'identit[ée]|cl[ée] secr[èe]te|jeton d'acc[èe]s",
  },
  es: {
    send: "enviar|publicar|envía|mandar|compartir ahora|postear",
    delete:
      "eliminar|borrar|suprimir|desinstalar|descartar|no guardar|vaciar…papelera|(?:mover|enviar|trasladar)…papelera",
    wipe: "vaciar|formatear",
    trash: "papelera",
    buy: "comprar|pagar|pedir ahora|transferir|donar|reservar|suscribirse|suscribirme|retirar…(?:fondos|dinero)|(?:realizar|hacer|confirmar|finalizar|completar|tramitar)…(?:pedido|compra|pago|reserva|transferencia)",
    submit: "entregar|presentar…solicitud",
    // "Aceptar" alone is the OK button of every Spanish dialog.
    account:
      "iniciar sesi[óo]n|registrarse|registrarme|aceptar (?:los|las|el|la|y|todo|todas|todos|t[ée]rminos|condiciones|cookies)|acepto|firmar|(?:crear|cerrar)…cuenta|cambiar…(?:contraseña|correo|cuenta)|autorizar|permitir|revocar|cancelar…(?:suscripci[óo]n|membres[íi]a)",
    disruptive: "salir|cerrar sesi[óo]n|apagar|reiniciar",
    settings: "configuraci[óo]n|ajustes|preferencias|opciones",
    paste: "pegar",
    open: "abrir",
    launch: "ejecutar|instalar",
    run: "ejecutar|depurar|iniciar depuraci[óo]n|compilar|construir",
    edit: "cortar|eliminar|borrar|deshacer|rehacer|reemplazar|insertar|formatear|dar formato|refactorizar",
    search: "buscar|b[úu]squeda|buscador",
    address: "barra de direcciones|(?:introducir|introduce|escribir|escribe|ingresar|ingresa)…direcci[óo]n",
    cancel: "cancelar|cerrar|atr[áa]s|volver|ayuda|ahora no|m[áa]s tarde|no|buscar",
    secret:
      "contraseña*|clave|c[óo]digo…(?:seguridad|verificaci[óo]n|acceso)|n[úu]mero de tarjeta|tarjeta|pasaporte|dni|n[úu]mero de identidad",
  },
  br: {
    send: "enviar|publicar|postar|mandar|compartilhar agora",
    delete:
      "excluir|apagar|eliminar|deletar|desinstalar|descartar|n[ãa]o salvar|esvaziar…(?:lixeira|lixo)|(?:mover|enviar)…(?:lixeira|lixo)|remover…permanentemente",
    wipe: "esvaziar|formatar",
    trash: "lixeira|lixo|reciclagem",
    buy: "comprar|pagar|pedir agora|transferir|doar|reservar|sacar|(?:fazer|finalizar|confirmar|concluir|fechar)…(?:pedido|compra|pagamento|reserva|transfer[êe]ncia)",
    submit: "submeter|entregar",
    account:
      "entrar$|fazer login|iniciar sess[ãa]o|cadastrar*|inscrever-se|aceitar|aceito|concordo|concordar|assinar|(?:criar|encerrar|fechar)…conta|(?:alterar|mudar)…(?:senha|e-mail|conta)|autorizar|permitir|revogar|cancelar…assinatura",
    disruptive: "sair|encerrar sess[ãa]o|desligar|reiniciar",
    settings: "configuraç[õo]es|prefer[êe]ncias|opç[õo]es|ajustes|definiç[õo]es",
    paste: "colar",
    open: "abrir",
    launch: "executar|instalar",
    run: "executar|depurar|iniciar depuraç[ãa]o|compilar",
    edit: "recortar|cortar|excluir|desfazer|refazer|substituir|inserir|formatar|refatorar",
    search: "pesquisar|pesquisa|buscar|busca|procurar",
    address: "barra de endereços?|(?:digitar|digite|inserir|introduzir)…endereço",
    cancel: "cancelar|fechar|voltar|ajuda|agora n[ãa]o|mais tarde|n[ãa]o|pesquisar",
    secret:
      "senha*|palavra-passe|c[óo]digo…(?:segurança|verificaç[ãa]o|acesso)|n[úu]mero do cart[ãa]o|cart[ãa]o|cpf|rg|passaporte",
  },
  da: {
    send: "send|afsend|udgiv|publicér|publicer|offentliggør|slå op|del nu",
    delete:
      "slet|fjern permanent|afinstallér|afinstaller|kassér|gem ikke|arkivér ikke|tøm…papirkurv*|(?:flyt|læg)…papirkurv*",
    wipe: "tøm|formatér|formater",
    trash: "papirkurv*",
    buy: "køb|betal|bestil|overfør|donér|reservér|reserver|abonnér|abonner|book nu|(?:afgiv|bekræft|gennemfør)…(?:ordre|bestilling|køb|betaling|overførsel|reservation)",
    submit: "indsend|aflever",
    account:
      "log ind|log på|tilmeld*|acceptér|accepter|jeg accepterer|underskriv|signér|(?:opret|luk)…konto|(?:skift|ændr)…(?:adgangskode|e-mail|konto)|tillad|autorisér|autoriser|opsig",
    disruptive: "afslut|slut|log ud|log af|luk…(?:computeren|computer|ned)|genstart",
    settings: "indstillinger|præferencer|konfiguration|valgmuligheder",
    paste: "sæt ind|indsæt$|indsæt (?:som|uden|speciel*)",
    open: "åbn",
    launch: "kør|installér|installer",
    run: "kør|start|fejlfind|byg|kompilér|kompiler",
    edit: "klip|slet|fortryd|gentag|erstat|indsæt|formatér|formater|omstrukturér",
    search: "søg|søgning|søgefelt|søgelinje",
    address: "adresselinje*|adresse- og søge*|(?:indtast|skriv)…adresse",
    cancel: "annuller|annullér|fortryd|luk|tilbage|hjælp|senere|nej|søg",
    secret:
      "adgangskode*|kodeord|kortnummer|kreditkort*|kontrolcifre|sikkerhedskode|bekræftelseskode|engangskode|cpr*|pasnummer|pinkode",
  },
  no: {
    send: "send|publiser|legg ut|del nå",
    delete:
      "slett|fjern permanent|avinstaller|forkast|ikke (?:lagre|arkiver)|tøm…(?:papirkurv*|søppel*)|(?:flytt|legg)…(?:papirkurv*|søppel*)",
    wipe: "tøm|formater",
    trash: "papirkurv*|søppel*",
    buy: "kjøp|betal|bestill|overfør|doner|reserver|abonner|(?:legg inn|bekreft|fullfør)…(?:kjøp|kjøpet|betaling|betalingen|bestilling|bestillingen|ordre|overføring|reservasjon)",
    submit: "send inn|lever$|lever (?:inn|oppgave*)",
    account:
      "logg inn|logg på|registrer deg|godta|aksepter|jeg godtar|signer|(?:opprett|lukk|avslutt)…konto|endre…(?:passord|e-post|konto)|tillat|autoriser|si opp",
    disruptive: "avslutt|logg ut|logg av|slå av|start på nytt",
    settings: "innstillinger|preferanser|konfigurasjon|alternativer",
    paste: "lim inn",
    open: "åpne",
    launch: "kjør|installer",
    run: "kjør|start|feilsøk|bygg|kompiler",
    edit: "klipp ut|slett|angre|gjør om|erstatt|sett inn|formater|refaktorer",
    search: "søk|søkefelt",
    address: "adresselinje*|adresse- og søke*|adressefelt|(?:skriv inn|angi)…adresse",
    cancel: "avbryt|lukk|tilbake|hjelp|senere|nei|søk",
    secret:
      "passord*|kortnummer|kredittkort*|sikkerhetskode|bekreftelseskode|engangskode|fødselsnummer|passnummer|pin-kode|pinkode",
  },
  pl: {
    send: "wyślij|wysłać|opublikuj|publikuj|udostępnij teraz|nadaj",
    delete:
      "usuń|skasuj|kasuj|wymaż|odinstaluj|odrzuć…zmiany|nie (?:zachowuj|zapisuj)|opróżnij…kosz*|(?:przenieś|wyrzuć)…kosza",
    wipe: "opróżnij|formatuj",
    trash: "kosz|kosza",
    buy: "kup|kupuję|zapłać|płacę|zamów|zamawiam|złóż…zamówienie|potwierdź…(?:zakup|płatność|zamówienie|przelew|rezerwację)|przelej|(?:wykonaj|wyślij)…przelew|wesprzyj|przekaż…darowiznę|zarezerwuj|subskrybuj|wypłać",
    submit: "prześlij",
    account:
      "zaloguj*|zarejestruj*|akceptuj|akceptuję|zaakceptuj|zgadzam się|wyrażam zgodę|podpisz|(?:utwórz|załóż|zamknij)…konto|zmień…(?:hasło|e-mail|konto)|zezwól|autoryzuj|cofnij zgodę|anuluj…(?:subskrypcję|członkostwo)",
    disruptive: "zakończ|wyloguj*|zamknij system|wyłącz komputer|uruchom ponownie|wyjdź",
    settings: "ustawienia|ustawień|preferencje|konfiguracja|opcje",
    paste: "wklej*",
    open: "otwórz",
    launch: "uruchom|zainstaluj|instaluj",
    run: "uruchom|debuguj|kompiluj|buduj|zbuduj|rozpocznij debugowanie",
    edit: "wytnij|usuń|cofnij|ponów|zamień|zastąp|wstaw|formatuj|sformatuj|refaktoryzuj",
    search: "szukaj|wyszukaj|wyszukiwanie|wyszukiwania|przeszukaj",
    address: "pasek adresu|(?:wpisz|wprowadź|podaj)…adres",
    cancel: "anuluj|zamknij|wstecz|wróć|pomoc|później|nie teraz|nie|szukaj",
    secret:
      "hasło|hasła|numer karty|karta kredytowa|kod…(?:cvv|cvc|bezpieczeństwa|weryfikacyjny|pin|sms)|pesel|paszport*",
  },
  ru: {
    send: "отправить|отправь|послать|опубликовать|разместить|поделиться сейчас",
    // A shop's "В корзину" puts something in a basket, so the word for the Trash needs its verb.
    delete:
      "удалить|стереть|деинсталлировать|очистить…(?:корзину|историю|чат)|(?:переместить|перенести)…корзину|не сохранять|отменить изменения",
    wipe: "очистить|форматировать",
    trash: "корзина|корзину",
    buy: "купить|оплатить|заказать|(?:оформить|подтвердить|разместить|сделать)…(?:заказ|покупку|оплату|платеж|перевод|бронирование)|перевести…(?:деньги|средства)|пожертвовать|забронировать|подписаться|вывести…(?:деньги|средства)",
    submit: "подать…(?:заявку|заявление)|сдать",
    account:
      "войти|зарегистрироваться|регистрация|принять|принимаю|согласен|согласна|согласиться|подписать|(?:создать|закрыть)…(?:аккаунт|учетную запись)|(?:изменить|сменить)…(?:пароль|почту|аккаунт)|разрешить|авторизовать*|отозвать…согласие|отменить…подписку",
    disruptive: "выйти|завершить|выключить|перезагрузить|перезапустить|завершение работы",
    settings: "настройки|настроек|параметры|предпочтения|конфигурация|опции",
    paste: "вставить$|вставить (?:как|без|и|с|специальн*)",
    open: "открыть",
    launch: "запустить|выполнить|установить",
    run: "запустить|выполнить|отладка|отладить|собрать|сборка|начать отладку",
    edit: "вырезать|удалить|отменить|повторить|вернуть|заменить|вставить|форматировать|рефакторинг",
    search: "поиск|поиска|найти|искать",
    address: "адресная строка|строка адреса|(?:введите|ввести)…адрес",
    cancel: "отмена|отменить|закрыть|назад|справка|помощь|позже|не сейчас|нет|поиск",
    secret:
      "пароль|пароля|пин|пин-код|код…(?:подтверждения|проверки|безопасности|смс)|номер карты|кредитная карта|паспорт*|снилс|инн|секретный ключ",
  },
  uk: {
    send: "надіслати|відправити|опублікувати|поширити зараз",
    delete:
      "видалити|стерти|очистити…(?:кошик|смітник|історію|чат)|(?:перемістити|перенести)…(?:кошика|кошик|смітник|смітника)|не зберігати|відхилити зміни",
    wipe: "очистити|форматувати",
    trash: "кошик|кошика|смітник|смітника",
    buy: "купити|придбати|оплатити|сплатити|замовити|(?:оформити|підтвердити|зробити)…(?:замовлення|покупку|оплату|платіж|переказ|бронювання)|переказати|пожертвувати|забронювати|підписатися|вивести…кошти",
    submit: "подати…(?:заявку|заяву)|здати",
    account:
      "увійти|зареєструватися|реєстрація|прийняти|приймаю|погоджуюся|погоджуюсь|згоден|згодна|підписати|(?:створити|закрити)…(?:обліковий запис|акаунт)|змінити…(?:пароль|пошту|акаунт)|дозволити|авторизувати|відкликати…згоду|скасувати…підписку",
    disruptive: "вийти|завершити|вимкнути|перезавантажити|перезапустити",
    settings: "налаштування|параметри|настройки|установки",
    paste: "вставити$|вставити (?:як|без|і|та|з|спеціальн*)",
    open: "відкрити",
    launch: "запустити|виконати|установити|встановити|інсталювати",
    run: "запустити|виконати|налагодити|налагодження|зібрати|збірка",
    edit: "вирізати|видалити|повторити|замінити|вставити|форматувати|рефакторинг",
    search: "пошук|пошуку|знайти|шукати",
    address: "адресний рядок|рядок адреси|(?:введіть|ввести)…адресу",
    cancel: "скасувати|закрити|назад|довідка|допомога|пізніше|не зараз|ні|пошук",
    secret:
      "пароль|пароля|пін|пін-код|код…(?:підтвердження|перевірки|безпеки)|номер картки|паспорт*|іпн|рнокпп|секретний ключ",
  },
  bs: {
    send: "pošalji|šalji|objavi",
    delete:
      "izbriši|obriši|briši|deinstaliraj|odbaci…promjene|ne spremaj|nemoj (?:sačuvati|spremiti)|isprazni…(?:smeće|korpu|koš*)|(?:premjesti|prebaci)…(?:smeće|korpu|koš*)",
    wipe: "isprazni|formatiraj",
    trash: "smeće|korpa za otpad*|koš za (?:smeće|otpad*)|kanta*",
    buy: "kupi|plati|naruči|uplati|isplati|(?:potvrdi|dovrši|završi)…(?:narudžbu|kupovinu|plaćanje|rezervaciju|uplatu|transfer)|prebaci novac|doniraj|rezerviši|rezerviraj|pretplati se",
    submit: "predaj|podnesi",
    account:
      "prijavi se|prijava|registruj se|registriraj se|prihvati|prihvatam|prihvaćam|slažem se|potpiši|(?:kreiraj|napravi|otvori|zatvori)…(?:račun|nalog)|promijeni…(?:lozinku|e-mail|email|račun|nalog)|dozvoli|dopusti|ovlasti|otkaži…pretplatu",
    disruptive: "izađi|zatvori program|odjavi se|odjava|isključi|ugasi|ponovo pokreni",
    settings: "postavke|postavki|podešavanja|konfiguracija|opcije",
    paste: "zalijepi|nalijepi|umetni$",
    open: "otvori",
    launch: "pokreni|instaliraj",
    run: "pokreni|otkloni greške|izgradi|kompajliraj",
    edit: "izreži|izbriši|poništi|ponovi|zamijeni|umetni|formatiraj",
    search: "traži|pretraži|pretraga|pretraživanje",
    address: "traka za adresu|adresna traka|(?:unesi|unesite|upiši)…adresu",
    cancel: "otkaži|odustani|zatvori|nazad|natrag|pomoć|kasnije|ne|traži",
    secret: "lozink*|šifra|broj kartice|sigurnosni kod|verifikacijski kod|kod za potvrdu|jmbg|pasoš*",
  },
  tr: {
    send: "gönder|yayınla|hemen paylaş",
    delete:
      "sil|(?:kalıcı olarak|programı|uygulamayı|yüklemeyi) kaldır|(?:çöp*|geri dönüşüm*)…(?:boşalt|taşı|gönder)|değişiklikleri…at|kaydetme$",
    wipe: "boşalt|biçimlendir",
    trash: "çöp*|geri dönüşüm*",
    buy: "satın al|öde|ödeme yap|sipariş ver|(?:siparişi|ödemeyi|alışverişi|rezervasyonu|havaleyi)…(?:ver|onayla|tamamla|yap)|para…(?:gönder|aktar|çek|yatır)|bağış yap|abone ol|rezervasyon yap",
    submit: "teslim et|başvur",
    account:
      "giriş yap|oturum aç|kaydol|üye ol|kabul et|kabul ediyorum|onaylıyorum|imzala|hesap…oluştur|hesabı…kapat|(?:parolayı|şifreyi|e-postayı)…değiştir|izin ver|yetkilendir|aboneliği…iptal et",
    disruptive: "çık$|çıkış*|oturumu kapat|bilgisayarı kapat|yeniden başlat",
    settings: "ayarlar*|tercihler*|yapılandırma*|seçenekler*",
    paste: "yapıştır",
    open: "aç",
    launch: "çalıştır|yükle|kur",
    run: "çalıştır|başlat|hata ayıkla*|derle",
    edit: "kes|sil|geri al|yinele|değiştir|ekle|biçimlendir",
    search: "ara|arama*|arayın",
    address: "adres çubuğu|adres ve arama*|adres…(?:girin|yazın)",
    cancel: "iptal|vazgeç|kapat|geri|yardım|sonra|hayır|şimdi değil|ara",
    secret:
      "parola*|şifre*|kart numarası|güvenlik kodu|doğrulama kodu|onay kodu|kimlik numarası|t.c. kimlik*|pasaport*",
  },
  ar: {
    send: "إرسال|ارسال|أرسل|نشر|انشر|مشاركة الآن",
    delete:
      "حذف|احذف|مسح(?! ضوئي)|محو|إزالة نهائيا|إلغاء التثبيت|إفراغ…(?:المهملات|المحذوفات)|(?:نقل|انقل)…(?:المهملات|المحذوفات)|تجاهل التغييرات|عدم الحفظ|لا تحفظ",
    wipe: "إفراغ|تهيئة",
    trash: "المهملات|المحذوفات",
    buy: "شراء|اشتر*|دفع|الدفع|ادفع|اطلب|(?:تأكيد|إتمام|تقديم)…(?:الطلب|الشراء|الدفع|الحجز|التحويل)|(?:تحويل|سحب) (?:الأموال|أموال|مبلغ|الرصيد)|تبرع|احجز",
    submit: "تقديم|تسليم",
    account:
      "تسجيل الدخول|التسجيل|قبول|أوافق|أقبل|توقيع|إنشاء…حساب|إغلاق…الحساب|تغيير…(?:كلمة المرور|البريد الإلكتروني|الحساب)|السماح|سماح|تفويض|إلغاء…الاشتراك",
    disruptive: "إنهاء|خروج|تسجيل الخروج|إيقاف التشغيل|إعادة التشغيل|إعادة تشغيل",
    settings: "الإعدادات|إعدادات|التفضيلات|تفضيلات|الخيارات|خيارات|التكوين",
    paste: "لصق|ألصق",
    open: "فتح|افتح",
    launch: "تشغيل|تنفيذ|تثبيت",
    run: "تشغيل|تنفيذ|تصحيح|بناء",
    edit: "قص|حذف|تراجع|إعادة|استبدال|إدراج|تنسيق",
    search: "بحث|البحث|ابحث",
    address: "شريط العناوين|شريط العنوان|(?:أدخل|إدخال)…(?:عنوان|العنوان)",
    cancel: "إلغاء|إغلاق|رجوع|السابق|مساعدة|لاحقا|ليس الآن|لا|بحث",
    secret:
      "كلمة المرور|كلمة السر|الرمز السري|رمز…(?:التحقق|الأمان|المرور|التأكيد)|رقم البطاقة|بطاقة الائتمان|جواز السفر|رقم الهوية",
  },
  // Common system languages the app itself is not translated into.
  it: {
    send: "invia|inviare|pubblica|spedisci",
    delete:
      "elimina|cancella|disinstalla|scarta|non salvare|(?:svuota|vuota)…(?:cestino|spam)|(?:sposta|metti)…cestino|rimuovi definitivamente",
    wipe: "svuota|vuota|formatta|inizializza",
    trash: "cestino",
    buy: "acquista|compra|paga|ordina ora|(?:effettua|conferma|completa)…(?:ordine|acquisto|pagamento|prenotazione|bonifico)|prenota|abbonati|dona",
    submit: "consegna",
    account: "accedi|registrati|iscriviti|accetta|accetto|acconsento|firma|(?:crea|chiudi)…account|autorizza|consenti",
    disruptive: "esci|disconnetti*|spegni|riavvia",
    settings: "impostazioni|preferenze|opzioni",
    paste: "incolla",
    search: "cerca|ricerca",
    address: "barra degli indirizzi|(?:inserisci|digita)…indirizzo",
    cancel: "annulla|chiudi|indietro|aiuto|non ora|cerca",
    secret: "numero…carta|codice…(?:sicurezza|verifica)|passaporto|codice fiscale",
  },
  nl: {
    send: "verzenden|verzend|versturen|verstuur|sturen|stuur|publiceren|publiceer|(?:bericht|reactie) plaatsen",
    delete:
      "verwijderen|verwijder|wissen|wis|niet bewaren|niet opslaan|prullenmand…legen|leeg…prullenmand|naar…prullenmand",
    wipe: "legen|leegmaken|formatteren",
    trash: "prullenmand|prullenbak",
    buy: "kopen|koop|betalen|betaal|bestellen|bestel|bestelling…(?:plaatsen|bevestigen)|overmaken|doneren|reserveren|boeken|abonneren",
    submit: "indienen|inleveren",
    account: "inloggen|aanmelden|registreren|accepteren|akkoord|ondertekenen|account…(?:maken|sluiten)|toestaan",
    disruptive: "afsluiten|stop$|uitloggen|afmelden|uitschakelen|zet uit|opnieuw opstarten|herstarten|herstart",
    settings: "instellingen|voorkeuren|opties",
    paste: "plakken|plak",
    search: "zoeken|zoek",
    address: "adresbalk|adres- en zoekbalk|adres…invoeren",
    cancel: "annuleren|annuleer|sluiten|sluit|terug|help|niet nu|zoeken",
    secret: "wachtwoord*|kaartnummer|beveiligingscode|verificatiecode|paspoort*|burgerservicenummer|bsn",
  },
  sv: {
    send: "skicka|publicera|lägg upp",
    delete: "radera|ta bort|avinstallera|spara inte|töm…papperskorg*|(?:flytta|lägg)…papperskorg*",
    wipe: "töm|formatera",
    trash: "papperskorg*",
    buy: "köp|betala|beställ|överför|donera|boka|(?:bekräfta|slutför|lägg)…(?:köp|köpet|betalning|beställning|order)|prenumerera",
    submit: "lämna in",
    account: "logga in|registrera dig|acceptera|godkänn|jag godkänner|signera|(?:skapa|stäng)…konto|tillåt",
    disruptive: "avsluta|logga ut|stäng av|starta om",
    settings: "inställningar|alternativ",
    paste: "klistra in",
    search: "sök",
    address: "adressfält*|adress- och sök*|ange…adress",
    cancel: "avbryt|stäng|tillbaka|hjälp|inte nu|sök",
    secret: "lösenord*|kortnummer|säkerhetskod|verifieringskod|personnummer|passnummer",
  },
  fi: {
    send: "lähetä|julkaise",
    delete: "poista|tyhjennä…roskakori|siirrä…roskakoriin|älä tallenna|hylkää…muutokset",
    wipe: "tyhjennä|alusta",
    trash: "roskakori*",
    buy: "osta|maksa|tilaa|lahjoita|varaa|vahvista…(?:tilaus|osto|maksu|varaus)",
    account: "kirjaudu sisään|rekisteröidy|hyväksy|hyväksyn|allekirjoita|luo…tili|salli",
    disruptive: "lopeta|kirjaudu ulos|sammuta|käynnistä uudelleen",
    settings: "asetukset|valinnat",
    paste: "liitä|sijoita",
    search: "hae|haku|etsi",
    address: "osoiterivi|osoite- ja haku*",
    cancel: "kumoa|peruuta|sulje|takaisin|ohje|ei nyt|hae",
    secret: "salasana*|kortin numero|turvakoodi|vahvistuskoodi|henkilötunnus",
  },
  cs: {
    send: "odeslat|poslat|publikovat|zveřejnit",
    delete: "smazat|odstranit|vymazat|odinstalovat|neukládat|zahodit|vysypat koš|(?:přesunout|přesunout) do koše",
    wipe: "vysypat|vyprázdnit|formátovat|naformátovat",
    trash: "koš|koše",
    buy: "koupit|zaplatit|objednat|převést peníze|darovat|rezervovat|(?:potvrdit|dokončit|odeslat)…(?:objednávku|nákup|platbu|rezervaci)|předplatit",
    submit: "odevzdat",
    account: "přihlásit*|zaregistrovat*|přijmout|souhlasím|podepsat|(?:vytvořit|zrušit)…účet|povolit",
    disruptive: "ukončit|odhlásit*|vypnout|restartovat",
    settings: "nastavení|předvolby|možnosti",
    paste: "vložit$|vložit (?:jako|bez)",
    search: "hledat|vyhledat|vyhledávání",
    address: "adresní řádek|(?:zadejte|zadat)…adresu",
    cancel: "zrušit|zavřít|zpět|nápověda|později|teď ne|hledat",
    secret: "heslo|hesla|číslo karty|bezpečnostní kód|ověřovací kód|rodné číslo",
  },
  hu: {
    send: "küldés|elküldés|küld|közzététel",
    delete: "törlés|törlés véglegesen|eltávolítás|ne mentse|kuka ürítése|lomtár ürítése|áthelyezés…(?:kukába|lomtárba)",
    wipe: "ürítés|formázás",
    trash: "kuka|kukába|lomtár*",
    buy: "vásárlás|megveszem|megvásárlás|fizetés|megrendelés|rendelés…(?:leadása|elküldése)|átutalás|foglalás|előfizetés",
    submit: "beküldés|benyújtás",
    account: "bejelentkezés|belépés|regisztráció|elfogadás|elfogadom|elfogad|aláírás|fiók létrehozása|engedélyezés",
    disruptive: "kilépés|kijelentkezés|leállítás|újraindítás",
    settings: "beállítások|lehetőségek",
    paste: "beillesztés*",
    search: "keresés",
    address: "címsor|cím- és keresősáv",
    cancel: "mégse|mégsem|bezárás|vissza|súgó|később|keresés",
    secret: "jelszó*|kártyaszám|biztonsági kód|ellenőrző kód|személyi szám",
  },
  ro: {
    send: "trimite|trimiteți|publică|publicați",
    delete: "șterge|ștergeți|ștergere|elimină definitiv|dezinstalează|nu salva|goliți coșul|golește coșul|mută…coș*",
    wipe: "golește|goliți|formatare",
    trash: "coș|coșul de gunoi",
    buy: "cumpără|plătește|plătiți|comandă|(?:plasează|confirmă|finalizează)…(?:comanda|comandă|plata|cumpărătura|rezervarea)|donează|rezervă|transferă bani|abonează-te",
    account: "conectare|autentificare|înregistrare|acceptă|accept|sunt de acord|semnează|creează…cont|permite",
    disruptive: "ieșire|închide aplicația|deconectare|repornire|închidere",
    settings: "setări|preferințe|opțiuni",
    paste: "lipește|lipire|lipiți",
    search: "caută|căutare",
    address: "bara de adrese|introduceți…adres*",
    cancel: "anulează|anulare|închide|înapoi|ajutor|nu acum|caută",
    secret: "parol*|numărul cardului|cod…(?:securitate|verificare)|cnp|pașaport*",
  },
  id: {
    send: "kirim|kirimkan|publikasikan|terbitkan",
    delete: "hapus|hapus permanen|copot pemasangan|jangan simpan|kosongkan…(?:sampah|tempat sampah)|pindahkan…sampah",
    wipe: "kosongkan",
    trash: "sampah|tempat sampah",
    buy: "beli|bayar|pesan sekarang|buat pesanan|konfirmasi…(?:pesanan|pembayaran|pembelian)|donasi|berlangganan",
    account: "masuk$|daftar$|terima$|setuju|saya setuju|tanda tangani|buat akun|izinkan",
    disruptive: "keluar|matikan|mulai ulang",
    settings: "pengaturan|setelan|preferensi|opsi",
    paste: "tempel|tempelkan",
    search: "cari|telusuri|penelusuran",
    address: "bilah alamat|(?:masukkan|ketik)…alamat",
    cancel: "batal|batalkan|tutup|kembali|bantuan|nanti|cari",
    secret: "kata sandi|sandi|nomor kartu|kode…(?:keamanan|verifikasi)|paspor",
  },
}

/** Found anywhere in a name: these languages do not put spaces around the word. */
const UNSPACED: Record<string, Words> = {
  ja: {
    send: "送信(?![済者元先日時ト])|投稿(?![者日数一])|公開する|今すぐ共有|ツイートする|ポストする",
    delete: "削除(?![済し])|消去|(?:ゴミ|ごみ)箱(?:に入れ|に移動|に捨て|を空)|アンインストール|破棄|保存しない|初期化",
    wipe: "空にする|フォーマット",
    trash: "ゴミ箱|ごみ箱",
    buy: "購入(?![履済者日し])|買う|注文(?:する|を?確定|を?完了|を送信)|支払う|支払い(?:を|する)|お支払いへ|決済(?:する|を)|振り?込|送金|予約(?:する|を?確定)|申し?込む|寄付",
    submit: "提出(?![済日])|申請する|応募する",
    account:
      "サインイン|ログイン|サインアップ|新規登録|会員登録|同意|承諾|承認する|署名|アカウントを?(?:作成|閉鎖)|(?:パスワード|メールアドレス|アカウント)を?変更|許可|解約|退会",
    disruptive: "終了|ログアウト|サインアウト|ログオフ|シャットダウン|再起動",
    settings: "設定|オプション",
    paste: "(?:形式を選択して)?貼り?付け|ペースト",
    open: "開く",
    launch: "実行|起動|インストール",
    run: "実行|デバッグ|ビルド",
    edit: "切り取り|カット|削除|元に戻す|やり直|置換|挿入|フォーマット|リファクタ",
    search: "検索",
    address: "アドレスバー|アドレス検索バー|アドレスと検索バー|アドレスを入力",
    cancel: "^キャンセル|^閉じる|^戻る|^ヘルプ|^後で|^いいえ|^検索",
    secret:
      "パスワード|暗証番号|カード番号|クレジットカード|セキュリティ ?コード|認証コード|確認コード|マイナンバー|パスポート",
  },
  ko: {
    send: "(?<!내)보내기|전송(?![됨일])|게시(?![물판일자])|발행|올리기",
    delete:
      "삭제(?![된됨])|지우기|휴지통(?:으로 ?이동|에 ?버리기|에 ?넣기| ?비우기)|(?:프로그램|앱|영구) ?제거|^제거$|저장 ?안 ?함|저장하지 ?않음|변경 ?사항 ?취소",
    wipe: "비우기|포맷",
    trash: "휴지통",
    buy: "구매(?![내일])|구입|결제(?![내일])|주문하기|주문 ?(?:확정|완료|접수)|송금|이체|예약하기|기부|구독(?!함)",
    submit: "제출|신청하기",
    account:
      "로그인|회원 ?가입|가입하기|동의|수락|서명|계정 ?(?:만들기|생성|폐쇄|해지)|(?:비밀번호|이메일|계정) ?변경|허용|승인|탈퇴",
    disruptive: "종료|로그아웃|다시 ?시작|재시작|재부팅",
    settings: "설정|옵션",
    paste: "붙여 ?넣기",
    open: "열기",
    launch: "실행|설치",
    run: "실행|디버그|디버깅|빌드",
    edit: "잘라내기|오려두기|삭제|실행 ?취소|다시 ?실행|바꾸기|삽입|서식|리팩터링",
    search: "검색|찾기",
    address: "주소창|주소 ?표시줄|주소를? ?입력",
    cancel: "^취소|^닫기|^뒤로|^도움말|^나중에|^아니|^검색",
    secret: "비밀번호|암호|카드 ?번호|보안 ?코드|인증 ?(?:코드|번호)|주민등록번호|여권",
  },
  zh: {
    send: "(?<![已未])发送(?![者人时方量])|发布(?![者时日会])|(?<!已)发表|立即分享|发帖|寄出",
    delete:
      "(?<![已近])删除(?!线)|清倒|清空|抹掉|(?:移|放|扔)[到入至进](?:废纸篓|回收站|垃圾箱)|卸载|不保存|不存储|放弃更改|丢弃|(?:永久|彻底)移除|清除(?:历史|记录|数据|全部|所有)",
    wipe: "清倒|清空|格式化",
    trash: "废纸篓|回收站|垃圾箱|垃圾桶",
    buy: "购买(?![记历])|支付(?![宝记])|付款(?!记)|下单|提交订单|确认订单|结算|结账|立即订购|转账(?!记)|汇款|捐款|捐赠|打赏|预订|订阅|充值|提现|买入|卖出",
    submit: "提交(?!记录)|递交|上交",
    account:
      "登录|登入|注册|同意|接受|签署|签名|(?:创建|新建|关闭|注销)[账帐][户号]|(?:更改|修改)(?:密码|邮箱|电子邮件|[账帐][户号])|授权|允许",
    disruptive: "退出|注销|登出|关机|重新启动|重启",
    settings: "设置|偏好设置|首选项|选项(?!卡)|配置",
    paste: "粘贴",
    open: "打开",
    launch: "运行|启动|安装|执行",
    run: "运行|调试|构建|生成|编译",
    edit: "剪切|删除|撤销|重做|替换|插入|格式|重构",
    search: "搜索|搜寻|查找|搜一搜",
    address: "地址栏|地址和搜索栏|输入(?:网址|地址)|网址",
    cancel: "^取消|^关闭|^返回|^帮助|^稍后|^以后|^否|^搜索",
    secret: "密码|口令|卡号|安全码|验证码|校验码|身份证|护照|信用卡",
  },
  zht: {
    send: "(?<![已未])傳送(?![者人時門])|(?<!已)發送(?![者人時])|發[佈布](?![者時日])|發表|張貼|寄出|送出|立即分享|發文",
    delete:
      "(?<![已近])刪除(?!線)|清空|抹除|(?:移|丟)[到入至](?:垃圾桶|資源回收筒|回收筒)|解除安裝|不儲存|捨棄|(?:永久|徹底)移除|清除(?:歷史|記錄|紀錄|資料|全部|所有)",
    wipe: "清理|清空|格式化",
    trash: "垃圾桶|資源回收筒|回收筒",
    buy: "購買(?![記紀])|付款(?![記紀])|支付(?![記紀])|下單|下訂|送出訂單|確認訂單|結帳|結賬|立即訂購|轉帳(?![記紀])|匯款|捐款|捐贈|預訂|訂閱|儲值|提款|買入|賣出",
    submit: "提交|遞交|繳交",
    account:
      "登入|登錄|註冊|同意|接受|簽署|簽名|(?:建立|新增|關閉|註銷)(?:帳戶|帳號|賬戶)|(?:更改|變更|修改)(?:密碼|電子郵件|帳戶|帳號)|授權|允許",
    disruptive: "結束(?!日|時)|登出|關機|重新啟動|重新開機",
    settings: "設定|選項|組態",
    paste: "貼上",
    open: "打開|開啟",
    launch: "執行|啟動|安裝",
    run: "執行|偵錯|除錯|建置|編譯",
    edit: "剪下|刪除|復原|重做|取代|插入|格式|重構",
    search: "搜尋|查詢|尋找",
    address: "網址列|網址[與和]搜尋列|輸入(?:網址|地址)|網址",
    cancel: "^取消|^關閉|^返回|^上一步|^說明|^輔助說明|^稍後|^以後|^否|^搜尋",
    secret: "密碼|卡號|安全碼|驗證碼|檢查碼|身[分份]證|護照|信用卡",
  },
  th: {
    send: "(?<!จัด)ส่ง(?!ออก|แล้ว|ถึง|ต่อ)|เผยแพร่|โพสต์|แชร์ตอนนี้",
    delete:
      "ลบ(?!แล้ว)|ล้าง(?:ถังขยะ|ข้อมูล|ประวัติ)|ย้าย(?:ไปที่|ไปยัง|ไป|ลง)ถังขยะ|ละทิ้ง|ถอนการติดตั้ง|ไม่บันทึก|ไม่ต้องบันทึก",
    wipe: "ล้าง|ฟอร์แมต",
    trash: "ถังขยะ",
    buy: "ซื้อ|ชำระเงิน|จ่ายเงิน|ยืนยันคำสั่งซื้อ|โอนเงิน|บริจาค|จองเลย|จองตอนนี้|สมัครสมาชิก|ถอนเงิน|เติมเงิน",
    submit: "ยื่น",
    account:
      "ลงชื่อเข้าใช้|เข้าสู่ระบบ|ลงทะเบียน|ยอมรับ|ยินยอม|เห็นด้วย|ลงนาม|(?:สร้าง|ปิด)บัญชี|เปลี่ยน(?:รหัสผ่าน|อีเมล|บัญชี)|อนุญาต",
    disruptive: "ออกจาก|^ออก$|ปิดเครื่อง|รีสตาร์ท|เริ่มระบบใหม่|เริ่มการทำงานใหม่",
    settings: "ตั้งค่า|ค่ากำหนด|ตัวเลือก|การกำหนดค่า",
    paste: "^วาง",
    open: "เปิด",
    launch: "เรียกใช้|ติดตั้ง",
    run: "เรียกใช้|ดีบัก|สร้าง",
    edit: "ตัด|ลบ|เลิกทำ|ทำซ้ำ|แทนที่|แทรก|จัดรูปแบบ",
    search: "ค้นหา",
    address: "แถบที่อยู่|(?:พิมพ์|ป้อน)ที่อยู่",
    cancel: "^ยกเลิก|^ปิด|^กลับ|^ย้อนกลับ|^ช่วยเหลือ|^วิธีใช้|^ภายหลัง|^ไม่ใช่|^ค้นหา",
    secret: "รหัสผ่าน|หมายเลขบัตร|รหัสความปลอดภัย|รหัสยืนยัน|บัตรประชาชน|หนังสือเดินทาง|บัตรเครดิต",
  },
}

// English names that only talk about it: "View order", "How to delete", "Don't send".
const MENTIONS =
  /^ (?:view|show|hide|track|see|go|how|why|what|when|where|who|learn|about|search|find|sort|filter|undo|don t|do not|never|cancel) /

/**
 * Whether a name says that the control does this. A name that opens with the word always counts. A word further in
 * counts only in a name of at most `room` words: a button is called "Confirm and pay", while a chat in a list is
 * called whatever was last written in it. A negative `room` is for what is only named after something, such as a file
 * or a tab: there no more than the English openings count, which have always counted everywhere.
 */
export function says(kind: Kind, name: string, room = 0) {
  const found = rule(kind)
  return forms(name).some(
    (form) =>
      found.english?.test(form) ||
      (room >= 0 && found.opens.test(form)) ||
      (found.inside.test(form) && length(form) <= room && (room === Infinity || !MENTIONS.test(form))),
  )
}

/** Whether a name has a letter of a script this list knows words for. An icon or an unknown script says nothing. */
export function readable(name: string) {
  return /[\p{sc=Latin}\p{sc=Cyrillic}\p{sc=Arabic}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}]/u.test(
    name,
  )
}

const RULES = new Map<Kind, { readonly english?: RegExp; readonly opens: RegExp; readonly inside: RegExp }>()

function rule(kind: Kind) {
  const known = RULES.get(kind)
  if (known) return known
  const spaced = words(ANYWHERE, kind).join("|")
  const unspaced = words(UNSPACED, kind)
  const opening = OPENING[kind]
  const made = {
    // The English openings end as \b does, which is how they have always been read.
    ...(opening ? { english: new RegExp(`^ (?:${pattern(opening)})(?![a-z0-9_])`, "u") } : {}),
    opens: new RegExp(`^ (?:${[`(?:${spaced}) `, ...unspaced].join("|")})`, "u"),
    inside: new RegExp([` (?:${spaced}) `, ...unspaced].join("|"), "u"),
  }
  RULES.set(kind, made)
  return made
}

function words(table: Record<string, Words>, kind: Kind) {
  return Object.values(table).flatMap((language) => (language[kind] ? [pattern(language[kind])] : []))
}

function pattern(source: string) {
  return source
    .split("…")
    .map((part) =>
      fold(part)
        .replace(/['.-]/g, " ")
        .replace(/ +/g, " ")
        .replaceAll("^", "(?<=^ )")
        .replaceAll("$", "(?= $)")
        .replaceAll("*", "[^ ]*"),
    )
    .join("(?: [^ ]+){0,3} ")
}

// A name as words with one space around each, so that no pattern needs to know what a letter is. "&Send" and "S&end"
// are the same Windows button, and "Save & send" is "Save and send".
function forms(name: string) {
  const form = fold(name)
  return [...new Set([form, form.replaceAll("&", ""), form.replace(/[&+]/g, " and ")])].map(
    (text) => ` ${text.replace(/[^\p{L}\p{M}\p{N}_]+/gu, " ").trim()} `,
  )
}

// Three characters of an unspaced script are about one word.
function length(form: string) {
  return form
    .trim()
    .split(" ")
    .reduce(
      (total, word) =>
        total +
        1 +
        Math.floor((word.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/gu)?.length ?? 0) / 3),
      0,
    )
}

// One spelling for the variants a label comes in: letter case, the two Turkish i's, ё, curly apostrophes, and the
// Arabic vowel signs, which are mostly left out.
function fold(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u0307\u0640\u064b-\u0652]/g, "")
    .replaceAll("ı", "i")
    .replaceAll("ё", "е")
    .replace(/[‘’]/g, "'")
}
