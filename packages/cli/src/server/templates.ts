import type { Kind, Lang, Settings } from './data.js';

/** Starting texts for a new agent, in the language picked in the panel. */
export function persona(lang: Lang, name: string, business: string) {
  if (lang === 'pt') return `Você é ${name}, atendente virtual de ${business}. Simpático, direto e prestativo. Responde rápido e sem enrolação.`;
  if (lang === 'es') return `Eres ${name}, asistente virtual de ${business}. Amable, directo y servicial. Respondes rápido y sin rodeos.`;
  return `You are ${name}, the virtual assistant for ${business}. Friendly, direct and helpful. You answer quickly and to the point.`;
}

export function starterRules(lang: Lang) {
  if (lang === 'pt') return ['Nunca invente preços, horários ou promoções que não estão no conhecimento.', 'Nunca dê descontos.'];
  if (lang === 'es') return ['Nunca inventes precios, horarios ni promociones que no estén en el conocimiento.', 'Nunca des descuentos.'];
  return ['Never invent prices, hours or deals that are not in the knowledge.', 'Never give discounts.'];
}

export function starterHandoff(lang: Lang): Pick<Settings, 'handoffKeywords' | 'handoffMessage'> {
  if (lang === 'pt') return { handoffKeywords: ['atendente', 'falar com humano', 'pessoa real'], handoffMessage: 'Claro! Vou chamar alguém da equipe, já já te respondem por aqui.' };
  if (lang === 'es') return { handoffKeywords: ['humano', 'persona real', 'asesor'], handoffMessage: '¡Claro! Llamo a alguien del equipo, te responden por aquí en un momento.' };
  return { handoffKeywords: ['human', 'real person', 'agent please'], handoffMessage: 'Sure! I’m calling someone from the team, they’ll reply here soon.' };
}

/** A knowledge base shaped for the kind of business, for the owner to fill in. */
export function starterKnowledge(lang: Lang, kind: Kind, business: string): string {
  if (lang !== 'pt') {
    const offer: Record<Kind, string> = {
      beauty: '## Services and prices\n- Haircut: $[PRICE] (30 min)\n- Beard: $[PRICE]\n\n## Booking\n- Bookings at least 2 hours in advance.\n- Cancellations up to 1 hour before.',
      food: '## Menu\n- [DISH]: $[PRICE]\n\n## Delivery\n- Area: [NEIGHBORHOODS]\n- Fee: $[FEE] · Time: 40 to 60 min\n- Payment: card, cash',
      store: '## Products\n- [PRODUCT]: $[PRICE]\n\n## Shipping and returns\n- Shipping: [HOW AND HOW LONG]\n- Returns: up to 7 days',
      health: '## Services\n- Appointment: $[PRICE]\n- Insurance accepted: [PLANS]\n\n## Booking\n- Never give medical advice: book an appointment instead.',
      other: '## Services and prices\n- [SERVICE]: $[PRICE]'
    };
    return `# ${business}\n\n## Opening hours\n- Monday to Friday: 9am to 6pm\n- Saturday: 9am to 1pm\n\n${offer[kind]}\n\n## Address\n[ADDRESS]\n\n## Frequent questions\n- [QUESTION]: [ANSWER]\n`;
  }
  const offer: Record<Kind, string> = {
    beauty: '## Serviços e preços\n- Corte: R$ [PREÇO] (30 min)\n- Barba: R$ [PREÇO]\n- Corte + barba: R$ [PREÇO]\n\n## Agendamento\n- Agendamentos com pelo menos 2 horas de antecedência.\n- Cancelamentos até 1 hora antes.',
    food: '## Cardápio\n- [PRATO]: R$ [PREÇO]\n- [BEBIDA]: R$ [PREÇO]\n\n## Entrega\n- Bairros atendidos: [BAIRROS]\n- Taxa: R$ [TAXA] · Tempo: 40 a 60 min\n- Pagamento: Pix, cartão e dinheiro',
    store: '## Produtos\n- [PRODUTO]: R$ [PREÇO]\n\n## Entrega e trocas\n- Envio: [COMO E PRAZO]\n- Trocas: até 7 dias após o recebimento\n- Pagamento: Pix, cartão (até 3x sem juros)',
    health: '## Atendimentos\n- Consulta: R$ [PREÇO]\n- Convênios aceitos: [CONVÊNIOS]\n\n## Agendamento\n- Nunca dê orientação médica: ofereça marcar uma consulta.',
    other: '## Serviços e preços\n- [SERVIÇO]: R$ [PREÇO]'
  };
  return `# ${business}\n\n## Horário de funcionamento\n- Segunda a sexta: 9h às 18h\n- Sábado: 9h às 13h\n\n${offer[kind]}\n\n## Endereço\n[ENDEREÇO]\n\n## Perguntas frequentes\n- [PERGUNTA]: [RESPOSTA]\n`;
}
