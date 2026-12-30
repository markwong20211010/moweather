const form = document.getElementById("login-form");
const passwordInput = document.getElementById("password");
const message = document.getElementById("login-message");
const submitButton = document.getElementById("submit-button");

async function redirectIfAuthenticated() {
    try {
        const response = await fetch("/auth/status", { cache: "no-store" });
        if (!response.ok) throw new Error(`驗證服務回應 HTTP ${response.status}`);
        const result = await response.json();
        if (result.authenticated) window.location.replace("/");
    } catch (error) {
        message.textContent = `${error.message}。請使用 run.bat 啟動本機服務。`;
    }
}

form.addEventListener("submit", async event => {
    event.preventDefault();
    message.textContent = "";
    submitButton.disabled = true;
    try {
        const response = await fetch("/auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password: passwordInput.value }),
            cache: "no-store",
        });
        if (response.status === 204) {
            await response.text();
            passwordInput.value = "";
            window.location.replace("/");
            return;
        }
        const result = await response.json();
        message.textContent = result.error || `驗證失敗（HTTP ${response.status}）。`;
    } catch (error) {
        message.textContent = `驗證服務無法連線：${error.message}`;
    } finally {
        submitButton.disabled = false;
    }
});

redirectIfAuthenticated();