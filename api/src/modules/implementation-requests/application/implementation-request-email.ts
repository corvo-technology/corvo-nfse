import {
  details,
  emailLayout,
  heading,
  note,
  type RenderedEmail,
} from '@/infra/external/email/email-templates';
import { formatBrazilianPhone } from '../domain/brazilian-phone';
import type {
  ImplementationRequest,
  IssuedDocument,
  MonthlyVolume,
  ServerAnswer,
} from '../domain/implementation-request';

const DOCUMENTS: Record<IssuedDocument, string> = {
  nfse: 'Serviço',
  nfe: 'NF-e',
  nfce: 'Cupom',
};
const VOLUMES: Record<MonthlyVolume, string> = {
  up_to_500: 'Até 500',
  '500_to_5000': '500 a 5 mil',
  over_5000: 'Mais de 5 mil',
};
const SERVERS: Record<ServerAnswer, string> = {
  yes: 'Sim',
  no: 'Não',
  unknown: 'Não sei',
};
const NOT_GIVEN = 'Não informado';

/** To the team, in Portuguese only. Every typed value goes through the layout's escaping. */
export function implementationRequestEmail(
  input: ImplementationRequest,
): RenderedEmail {
  return {
    ...emailLayout(`Pedido de implantação: ${input.company}`, [
      heading('Pedido de implantação'),
      details([
        ['Nome', input.name],
        ['Empresa', input.company],
        ['E-mail', input.email],
        [
          'WhatsApp',
          input.whatsapp ? formatBrazilianPhone(input.whatsapp) : NOT_GIVEN,
        ],
        ['Emitem', input.issues.map((id) => DOCUMENTS[id]).join(', ')],
        ['Notas por mês', input.volume ? VOLUMES[input.volume] : NOT_GIVEN],
        ['Já têm servidor', input.server ? SERVERS[input.server] : NOT_GIVEN],
      ]),
      note('Responder este e-mail escreve direto para quem fez o pedido.'),
    ]),
    replyTo: input.email,
  };
}
