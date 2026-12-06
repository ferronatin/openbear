export type Lang = 'pt' | 'en' | 'es';

export const IMAGE = 'ghcr.io/ferronatin/openbear:latest';

/** docker-compose.yml for this computer: the panel on the chosen port, data in a named volume. */
export function composeFile(port: number, timezone = 'America/Sao_Paulo') {
  return `# OpenBear: the panel opens on http://localhost:${port}
# Update: docker compose pull && docker compose up -d
services:
  openbear:
    image: ${IMAGE}
    container_name: openbear
    restart: unless-stopped
    ports:
      - "${port}:3000"
    volumes:
      - openbear_data:/data
    environment:
      - TZ=${timezone}

volumes:
  openbear_data:
`;
}

/** package.json for running OpenBear with Node (no Docker): `npm start` opens the panel. */
export function nodePackage(cliVersion: string, port: number) {
  return `${JSON.stringify(
    {
      name: 'openbear',
      private: true,
      type: 'module',
      scripts: { start: `openbear serve --port ${port} --data ./data` },
      dependencies: { '@openbear/cli': `^${cliVersion}` }
    },
    null,
    2
  )}\n`;
}
