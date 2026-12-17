import { route, canEdit } from '../../../lib/auto/server'

export default route({
  GET: async (req, a) => ({
    role: a.role, email: a.email, name: a.name, canEdit: canEdit(a),
    partner: a.partner ? { id: a.partner.id, name: a.partner.name } : null,
  }),
}, { read: 'any' })
