import DOM

attempts = 0

username = DOM.select("#username")
password = DOM.select("#password")

message = DOM.create("p", "body", id="message")
toggle = DOM.create("button", "body", text="Show password")


def show(text, color):
    DOM.text(message, text)
    message.style.color = color


def check_login():
    global attempts
    name = username.value.strip()

    if not name or not password.value:
        show("Please fill in both boxes.", "orange")
    elif len(password.value) < 6:
        show("Password needs at least 6 characters.", "red")
    else:
        attempts += 1
        show(f"Hello, {name}! (login #{attempts})", "green")
        password.value = ""


@DOM.on("#login", "click")
def login():
    check_login()


@DOM.on(password, "keydown")
def enter_key(event):
    if event.key == "Enter":
        check_login()


@DOM.on(toggle, "click")
def toggle_password():
    hidden = password.type == "password"
    password.type = "text" if hidden else "password"
    DOM.text(toggle, "Hide password" if hidden else "Show password")


username.focus()
