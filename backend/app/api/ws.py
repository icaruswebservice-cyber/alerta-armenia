from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..realtime import hub

router = APIRouter()


@router.websocket("/ws/incidents")
async def incidents_ws(ws: WebSocket):
    """Eventos: incident.created / incident.updated / incident.expired. Los clientes filtran por cercanía."""
    await hub.connect(ws)
    try:
        while True:
            await ws.receive_text()  # ping del cliente
    except WebSocketDisconnect:
        hub.disconnect(ws)
