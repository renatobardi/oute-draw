style direction: down

client "Client" [icon: user]
queue "Orders" [icon: queue, role: messaging]

group "Backend" role: service {
  api "API" [icon: server]
  worker "Worker" [icon: gear]
  db "Database" [icon: database, role: data]
}

client > api : POST /orders
api --> queue
queue --> worker
api > db
worker > db
