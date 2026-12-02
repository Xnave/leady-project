import { Phone } from "lucide-react";
import { SiInstagram, SiInstagramHex, SiWhatsapp, SiWhatsappHex } from "@icons-pack/react-simple-icons";

const SIZE = 18;

export function WhatsAppContactLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="contact-brand-link"
      aria-label={label}
      title={label}
    >
      <SiWhatsapp size={SIZE} color={SiWhatsappHex} aria-hidden />
    </a>
  );
}

export function PhoneContactLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} className="contact-brand-link tone-phone" aria-label={label} title={label}>
      <Phone size={SIZE} strokeWidth={2} aria-hidden />
    </a>
  );
}

export function InstagramContactLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="contact-brand-link"
      aria-label={label}
      title={label}
    >
      <SiInstagram size={SIZE} color={SiInstagramHex} aria-hidden />
    </a>
  );
}