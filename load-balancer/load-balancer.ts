import http, {IncomingMessage, ServerResponse} from 'node:http'

type strategy = "round-robin" | "least-connection"