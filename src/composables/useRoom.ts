import { ref, computed, onMounted } from 'vue'
import type { Room, Topic, Member, TopicType } from '@/types'
import { TOPIC_COLORS } from '@/types'
import { 
  getRooms, getRoomById, getRoomByCode, saveRoom, deleteRoom 
} from '@/utils/storage'
import { 
  generateId, generateRoomCode, addDays, getRandomItem, shuffleArray 
} from '@/utils/helpers'
import { AVATAR_EMOJIS } from '@/types'

const UNDO_TIMEOUT = 5000

export function useRoom() {
  const rooms = ref<Room[]>([])
  const currentRoom = ref<Room | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const recentlyDeletedTopic = ref<{ roomId: string; topicId: string } | null>(null)
  let undoTimer: number | null = null

  const cleanExpiredDeletedTopics = () => {
    const allRooms = getRooms()
    const now = new Date().getTime()
    let hasChanges = false

    allRooms.forEach(room => {
      const originalLength = room.topics.length
      room.topics = room.topics.filter(topic => {
        if (!topic.deletedAt) return true
        const deletedTime = new Date(topic.deletedAt).getTime()
        return (now - deletedTime) < UNDO_TIMEOUT
      })
      if (room.topics.length !== originalLength) {
        hasChanges = true
        saveRoom(room)
      }
    })

    return hasChanges
  }

  const loadRooms = () => {
    cleanExpiredDeletedTopics()
    rooms.value = getRooms()
  }

  const createRoom = (name: string, hostName: string): Room => {
    const now = new Date()
    const expiresAt = addDays(now, 7)
    
    const room: Room = {
      id: generateId(),
      name,
      code: generateRoomCode(),
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      status: 'preparing',
      currentTurn: 0,
      members: [
        {
          id: generateId(),
          roomId: '',
          name: hostName,
          avatar: getRandomItem(AVATAR_EMOJIS),
          isHost: true
        }
      ],
      topics: [],
      shuffledTopics: []
    }
    
    room.members.forEach(m => m.roomId = room.id)
    saveRoom(room)
    loadRooms()
    return room
  }

  const joinRoomByCode = (code: string, memberName: string): Room | null => {
    const room = getRoomByCode(code.toUpperCase())
    if (!room) {
      error.value = '房间不存在'
      return null
    }
    
    const existingMember = room.members.find(m => m.name === memberName)
    if (existingMember) {
      currentRoom.value = room
      return room
    }
    
    const newMember: Member = {
      id: generateId(),
      roomId: room.id,
      name: memberName,
      avatar: getRandomItem(AVATAR_EMOJIS),
      isHost: false
    }
    
    room.members.push(newMember)
    saveRoom(room)
    loadRooms()
    currentRoom.value = room
    return room
  }

  const loadRoom = (id: string): boolean => {
    const room = getRoomById(id)
    if (room) {
      currentRoom.value = room
      return true
    }
    error.value = '房间不存在'
    return false
  }

  const addTopic = (
    roomId: string, 
    content: string, 
    type: TopicType, 
    author: string,
    isAnonymous: boolean = false
  ): Topic | null => {
    const room = getRoomById(roomId)
    if (!room) return null

    const topic: Topic = {
      id: generateId(),
      roomId,
      content,
      type,
      author,
      isAnonymous,
      isFlipped: false,
      createdAt: new Date().toISOString(),
      color: TOPIC_COLORS[type]
    }

    room.topics.push(topic)
    saveRoom(room)
    
    if (currentRoom.value?.id === roomId) {
      currentRoom.value = room
    }
    loadRooms()
    
    return topic
  }

  const removeTopic = (roomId: string, topicId: string): boolean => {
    const room = getRoomById(roomId)
    if (!room) return false

    const topic = room.topics.find(t => t.id === topicId)
    if (!topic) return false

    topic.deletedAt = new Date().toISOString()
    saveRoom(room)
    
    if (currentRoom.value?.id === roomId) {
      currentRoom.value = room
    }
    loadRooms()

    recentlyDeletedTopic.value = { roomId, topicId }
    if (undoTimer) {
      clearTimeout(undoTimer)
    }
    undoTimer = window.setTimeout(() => {
      permanentlyDeleteTopic(roomId, topicId)
      recentlyDeletedTopic.value = null
    }, UNDO_TIMEOUT)
    
    return true
  }

  const restoreTopic = (roomId: string, topicId: string): boolean => {
    const room = getRoomById(roomId)
    if (!room) return false

    const topic = room.topics.find(t => t.id === topicId)
    if (!topic || !topic.deletedAt) return false

    delete topic.deletedAt
    saveRoom(room)
    
    if (currentRoom.value?.id === roomId) {
      currentRoom.value = room
    }
    loadRooms()

    if (undoTimer) {
      clearTimeout(undoTimer)
      undoTimer = null
    }
    recentlyDeletedTopic.value = null
    
    return true
  }

  const permanentlyDeleteTopic = (roomId: string, topicId: string): boolean => {
    const room = getRoomById(roomId)
    if (!room) return false

    room.topics = room.topics.filter(t => t.id !== topicId)
    saveRoom(room)
    
    if (currentRoom.value?.id === roomId) {
      currentRoom.value = room
    }
    loadRooms()
    
    return true
  }

  const getRecentlyDeletedTopic = () => recentlyDeletedTopic.value

  const getUndoTimeRemaining = (): number => {
    if (!recentlyDeletedTopic.value || !undoTimer) return 0
    return UNDO_TIMEOUT
  }

  const startGame = (roomId: string): boolean => {
    const room = getRoomById(roomId)
    const activeTopics = room?.topics.filter(t => !t.deletedAt) || []
    if (!room || activeTopics.length < 1) {
      error.value = '至少需要1个话题才能开始'
      return false
    }

    room.status = 'playing'
    room.currentTurn = 0
    room.shuffledTopics = shuffleArray(activeTopics.map(t => t.id))
    saveRoom(room)
    
    if (currentRoom.value?.id === roomId) {
      currentRoom.value = room
    }
    loadRooms()
    
    return true
  }

  const endGame = (roomId: string): boolean => {
    const room = getRoomById(roomId)
    if (!room) return false

    room.status = 'ended'
    saveRoom(room)
    
    if (currentRoom.value?.id === roomId) {
      currentRoom.value = room
    }
    loadRooms()
    
    return true
  }

  const resetGame = (roomId: string): boolean => {
    const room = getRoomById(roomId)
    if (!room) return false

    room.status = 'preparing'
    room.currentTurn = 0
    room.shuffledTopics = []
    room.topics.forEach(t => t.isFlipped = false)
    saveRoom(room)
    
    if (currentRoom.value?.id === roomId) {
      currentRoom.value = room
    }
    loadRooms()
    
    return true
  }

  const removeRoom = (id: string): boolean => {
    deleteRoom(id)
    loadRooms()
    if (currentRoom.value?.id === id) {
      currentRoom.value = null
    }
    return true
  }

  const activeRooms = computed(() => 
    rooms.value.filter(r => r.status !== 'ended')
  )

  const getActiveTopicsCount = (roomId: string): number => {
    const room = getRoomById(roomId)
    if (!room) return 0
    return room.topics.filter(t => !t.deletedAt).length
  }

  const getRecentlyDeletedTopicContent = (roomId: string): string | null => {
    const room = getRoomById(roomId)
    if (!room) return null
    const deletedTopic = room.topics.find(t => t.deletedAt)
    return deletedTopic ? deletedTopic.content : null
  }

  const hasRecentlyDeletedTopic = (roomId: string): boolean => {
    return recentlyDeletedTopic.value?.roomId === roomId
  }

  onMounted(() => {
    loadRooms()
  })

  return {
    rooms,
    currentRoom,
    loading,
    error,
    activeRooms,
    recentlyDeletedTopic,
    loadRooms,
    createRoom,
    joinRoomByCode,
    loadRoom,
    addTopic,
    removeTopic,
    restoreTopic,
    permanentlyDeleteTopic,
    getRecentlyDeletedTopic,
    getUndoTimeRemaining,
    getActiveTopicsCount,
    getRecentlyDeletedTopicContent,
    hasRecentlyDeletedTopic,
    startGame,
    endGame,
    resetGame,
    removeRoom,
  }
}
