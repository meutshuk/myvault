from email.message import EmailMessage
from typing import Protocol

from aiosmtplib import SMTP

from app.config import Settings, get_settings


class MailerNotConfigured(Exception):
    pass


class Mailer(Protocol):
    async def send(self, to: str, subject: str, body: str) -> None: ...


class SmtpMailer:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    async def send(self, to: str, subject: str, body: str) -> None:
        settings = self._settings
        if not settings.smtp_host or not settings.smtp_from:
            if settings.dev_console_mailer:
                print(
                    f"\n[MyVault Dev Mailer] To: {to} | Subject: {subject}\n{body}\n",
                    flush=True,
                )
                return
            raise MailerNotConfigured
        message = EmailMessage()
        message["From"] = settings.smtp_from
        message["To"] = to
        message["Subject"] = subject
        message.set_content(body)
        smtp = SMTP(
            hostname=settings.smtp_host,
            port=settings.smtp_port,
            start_tls=settings.smtp_starttls,
        )
        await smtp.connect()
        try:
            if settings.smtp_user:
                await smtp.login(settings.smtp_user, settings.smtp_password)
            await smtp.send_message(message)
        finally:
            await smtp.quit()


def get_mailer() -> Mailer:
    return SmtpMailer(get_settings())
